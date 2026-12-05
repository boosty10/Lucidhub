// JFLO-UNO table layout (UnoGame.tsx + UnoCard.tsx @ 660c80e3), talking to the hub instead of Socket.IO.

import { api, connectLobby, context, escapeHtml, header, bindLogout } from "/platform/hub-ui.js";
import { isMuted, playSound, setMuted, unlockSounds } from "/play/uno/assets/sounds.js";
import { flipFrom, flyBack, rectOf } from "/play/uno/assets/fx.js";

const COLORS = ["RED", "YELLOW", "GREEN", "BLUE"];
const COLOR_HEX = { RED: "#f24f9a", YELLOW: "#f2c84b", GREEN: "#39d879", BLUE: "#55a9ff" };
const REACTIONS = ["😂", "🔥", "😭", "💀", "👑", "❤️", "🖕"];

function symbol(card, corner) {
  if (!card) return "";
  if (card.value === "SKIP") return "⊘";
  if (card.value === "REVERSE") return "↗↙";
  if (card.value === "DRAW_TWO") return "+2";
  if (card.value === "WILD") return corner ? "W" : "WILD";
  if (card.value === "WILD_DRAW_FOUR") return "+4";
  return card.value;
}

function cardEl(card, opts = {}) {
  const w = opts.w || 64;
  const h = opts.h || 92;
  const face = document.createElement(opts.click ? "button" : "div");
  face.type = opts.click ? "button" : undefined;
  const wild = !card || card.color == null;
  const kind = !card ? "jflo-card-back" : wild ? "jflo-card-wild" : `jflo-card-${card.color.toLowerCase()}`;
  face.className = `jflo-card ${kind}${opts.playable ? " jflo-card-playable" : ""}${opts.dimmed ? " jflo-card-dimmed" : ""}`;
  face.style.width = `${w}px`;
  face.style.height = `${h}px`;
  face.style.setProperty("--jflo-number-size", `${Math.round(w * 0.46)}px`);
  face.style.setProperty("--jflo-wild-size", `${Math.round(w * 0.27)}px`);
  face.style.setProperty("--jflo-corner-size", `${Math.max(8, Math.round(w * 0.2))}px`);
  if (card?.chosenColor) face.style.setProperty("--jflo-card-accent", COLOR_HEX[card.chosenColor]);
  if (!card) {
    face.innerHTML = `<span class="jflo-card-back-inner"><span class="jflo-card-crown">♛</span><strong>JFLO</strong><small>MORE THAN GAMES</small></span>`;
  } else {
    face.innerHTML = `<div class="jflo-card-sheen"></div><div class="jflo-card-orbit"></div><span class="jflo-card-corner top">${escapeHtml(symbol(card, true))}</span><span class="jflo-card-corner bottom">${escapeHtml(symbol(card, true))}</span><div class="jflo-card-center">${wild ? '<span class="jflo-card-wild-dots"></span>' : ""}<strong>${escapeHtml(symbol(card, false))}</strong></div><span class="jflo-card-mini-logo">♛ JFLO</span>`;
  }
  if (opts.click) face.onclick = opts.click;
  return face;
}

function playable(card, view) {
  if (!view || view.phase !== "PLAYING") return false;
  if (view.hasDrawnThisTurn && view.you?.drawnCardId && card.id !== view.you.drawnCardId) return false;
  if (view.pendingDraw > 0) return view.pendingDrawType === "WILD_DRAW_FOUR" ? card.value === "WILD_DRAW_FOUR" : card.value === "DRAW_TWO";
  if (card.color == null) return true;
  if (card.color === view.currentColor) return true;
  return Boolean(view.topCard && view.topCard.color && view.topCard.value === card.value);
}

function seatPos(index, total) {
  if (total <= 1) return "bottom";
  if (index === 0) return "bottom";
  if (index === 1) return "top";
  if (index === 2) return "left";
  if (index === 3) return "right";
  return index % 2 ? "top" : "bottom";
}

export async function mountTable(root) {
  const ctx = await context();
  const spectator = location.pathname.includes("/watch/");
  const id = location.pathname.split("/").filter(Boolean).pop();
  const base = "/api/play/" + ctx.game.id;
  const me = await (await api(base + "/me")).json();
  if (!me || me.error) { location.href = ctx.prefix; return; }
  const headerHost = document.getElementById("header");
  if (headerHost) {
    headerHost.innerHTML = header(me, "duck", ctx);
    bindLogout();
  }
  window.addEventListener("pointerdown", () => unlockSounds(), { once: true });
  let view = null;
  let soundOn = !isMuted();
  let unoArmed = false;
  let picked = [];
  let dealt = false;
  let badges = {};
  let glow = "pink";
  try { glow = localStorage.getItem("jflo-cosmetic") || "pink"; } catch { /* private mode */ }
  const notice = document.getElementById("notice");
  const badgeRes = await api(`${base}/badges?ids=${encodeURIComponent(me.id)}`);
  if (badgeRes.ok) badges = await badgeRes.json();

  function paint() {
    if (!view || view.error) {
      root.innerHTML = `<p class="error">${escapeHtml(view?.error || "This table is not here anymore.")}</p>`;
      return;
    }
    const mine = view.you;
    const turn = view.players[view.turnIndex];
    const myTurn = Boolean(mine && turn && turn.userId === mine.userId && view.phase === "PLAYING");
    const left = view.turnEndsAt ? Math.max(0, Math.ceil((view.turnEndsAt - Date.now()) / 1000)) : null;
    const shell = document.createElement("main");
    shell.className = `jflo-table-page jflo-game-shell jflo-cosmetic-${glow}${spectator || !mine ? " jflo-spectator-mode" : ""}`;
    const seats = view.players.map((player, index) => {
      const pos = seatPos(index, view.players.length);
      const active = turn && turn.userId === player.userId && view.phase === "PLAYING";
      const you = player.userId === me.id;
      const catchable = player.handCount === 1 && !player.saidUno && !you && view.phase === "PLAYING" && mine;
      return `<div class="jflo-seat jflo-seat-${pos}${active ? " is-active" : ""}${you ? " is-you" : ""}" data-seat="${escapeHtml(player.userId)}">
        <div class="jflo-seat-face-wrap"><div class="jflo-seat-face">${escapeHtml((player.username || "?").slice(0, 1))}</div><span class="jflo-hand-badge${player.handCount === 1 ? " is-uno" : ""}">${player.handCount === 1 ? "UNO" : player.handCount}</span></div>
        <div><div class="jflo-seat-name">${you ? "You" : escapeHtml(player.username)} ${(badges[player.userId] || []).map((badge) => `<span class="jflo-badge b-${badge.kind}" title="${escapeHtml(badge.tip)}">${badge.icon ? `<i>${badge.icon}</i>` : ""}${escapeHtml(badge.label)}</span>`).join("")}</div>${active ? `<div class="jflo-seat-status">${you ? "YOUR TURN" : "TURN"}</div>` : ""}${(view.forfeits || []).includes(player.userId) ? `<div class="jflo-seat-status">FORFEIT</div>` : ""}</div>
        ${catchable ? `<button type="button" class="jflo-catch" data-catch="${escapeHtml(player.userId)}">Catch UNO</button>` : ""}
      </div>`;
    }).join("");
    const hand = mine ? mine.hand : [];
    shell.innerHTML = `
      <section class="jflo-game-main">
        <div class="jflo-game-topbar jflo-table-topbar">
          <div>
            <div class="jflo-game-title">UNO <span>•</span> Table #${escapeHtml(String(id).slice(0, 6))}</div>
            <div class="jflo-game-subtitle">${view.phase === "FINISHED" ? "Game over" : myTurn ? "Your turn" : turn ? "Waiting on " + escapeHtml(turn.username) : "Waiting"}${spectator ? " · Spectator" : ""}</div>
          </div>
          <div class="jflo-live-status">
            ${left != null && view.phase === "PLAYING" ? `<span class="jflo-timer${left <= 8 ? " danger" : ""}">${left}s</span>` : ""}
            <button type="button" class="jflo-sound-toggle" id="soundBtn">${soundOn ? "🔊" : "🔇"}</button>
            <span class="jflo-live"><i></i> Live</span>
          </div>
        </div>
        <div class="jflo-table-wrap"><div class="jflo-table">
          ${seats}
          <div class="jflo-turn-indicator"><span class="jflo-turn-dot"></span><span>${myTurn ? "YOUR TURN" : turn ? escapeHtml(turn.username.toUpperCase()) + "'S TURN" : "WAITING"}</span></div>
          <div class="jflo-direction-indicator">${view.direction === 1 ? "↻" : "↺"}</div>
          <div class="jflo-center-piles">
            <div class="jflo-pile draw-pile"><div id="drawStack"></div><span>${view.drawPileCount} left</span><small class="jflo-pile-label">DRAW</small></div>
            <div class="jflo-pile discard-pile"><div class="jflo-discard-wrap" id="discard"></div><span class="jflo-current-color"><i style="background:${COLOR_HEX[view.currentColor]}"></i> ${escapeHtml((view.currentColor || "").toLowerCase())}</span><small class="jflo-pile-label">DISCARD</small></div>
          </div>
          <div class="jflo-color-indicator"><i style="background:${COLOR_HEX[view.currentColor]}"></i> CURRENT COLOR <b>${escapeHtml(view.currentColor || "")}</b></div>
        </div></div>
        <div id="handBox"></div>
        <div class="jflo-spectator-bar"><div><span class="jflo-watch-eye">👁</span><strong>${spectator || !mine ? "WATCHING" : "LIVE AUDIENCE"}</strong><small>${spectator ? "Spectator mode" : "Live audience"}</small></div><div class="jflo-spectator-reactions" id="reacts"></div></div>
      </section>
      <aside class="jflo-sidebar">
        <div class="jflo-panel"><div class="jflo-panel-head"><strong>Players</strong><span>${view.players.length}</span></div>
          <div class="jflo-player-list">${view.players.map((p) => `<div class="jflo-player-row${p.userId === me.id ? " you" : ""}"><div class="jflo-seat-face">${escapeHtml((p.username || "?").slice(0, 1))}</div><strong>${escapeHtml(p.username)}</strong><small>${p.handCount} cards</small></div>`).join("")}</div>
        </div>
        <div class="jflo-panel"><div class="jflo-panel-head"><strong>Table chat</strong></div><div class="jflo-log" id="chatLog"></div><form id="chatForm"><input id="chatInput" maxlength="240" placeholder="${spectator ? "Chat with the table…" : "Message the table…"}"><button class="jflo-btn" type="submit">Send</button></form></div>
        <div class="jflo-panel"><div class="jflo-panel-head"><strong>Game log</strong><span class="jflo-panel-live"><i></i> Live</span></div><div class="jflo-log">${(view.log || []).slice().reverse().map((line) => `<div class="jflo-log-row"><i class="jflo-log-dot"></i>${escapeHtml(line.message)}</div>`).join("") || "<div class=\"jflo-log-empty\">Nothing yet.</div>"}</div></div>
        <div class="jflo-cosmetics"><div class="jflo-cosmetic-title">Card glow</div><div class="jflo-cosmetic-grid" id="glowGrid"></div></div>
        ${view.phase === "FINISHED" ? `<div class="jflo-quote-panel"><strong>${escapeHtml(view.winnerName || "Game over")}</strong><span>MORE THAN GAMES</span></div>` : `<div class="jflo-quote-panel"><strong>More Than Games.</strong><span>TRADE · PLAY · WIN · REPEAT</span></div>`}
      </aside>
      <div id="colorPick" class="jflo-waiting-overlay" style="display:none"><strong>Choose a color</strong><div id="colorBtns"></div></div>`;
    root.replaceChildren(shell);
    const draw = document.getElementById("drawStack");
    draw.append(cardEl(null, { w: 84, h: 122, click: myTurn && !view.hasDrawnThisTurn ? () => act({ action: "draw" }) : null, playable: myTurn && !view.hasDrawnThisTurn }));
    const discard = document.getElementById("discard");
    discard.append(cardEl(view.topCard, { w: 84, h: 122 }));
    const handBox = document.getElementById("handBox");
    if (mine) {
      const box = document.createElement("div");
      box.className = "jflo-handbox";
      const row = document.createElement("div");
      row.className = "jflo-hand";
      for (const card of hand) {
        const hot = myTurn && playable(card, view);
        const slot = document.createElement("span");
        slot.className = "jflo-hand-slot";
        const order = picked.indexOf(card.id);
        const first = hand.find((item) => item.id === picked[0]);
        const pickable = picked.length > 0 && order === -1 && first && card.color && card.value === first.value;
        slot.className = `jflo-hand-slot${order !== -1 ? " is-picked" : ""}${pickable ? " is-pickable" : ""}`;
        slot.dataset.card = card.id;
        slot.append(cardEl(card, { playable: hot || pickable, dimmed: myTurn && !hot && !pickable, click: () => onCard(card, hand, myTurn) }));
        if (order !== -1) {
          const mark = document.createElement("i");
          mark.className = "jflo-pick-badge";
          mark.textContent = String(order + 1);
          slot.append(mark);
        }
        row.append(slot);
      }
      if (picked.length) {
        const bar = document.createElement("div");
        bar.className = "jflo-pick-bar";
        const value = hand.find((item) => item.id === picked[0])?.value;
        bar.innerHTML = `<span>Dropping ${picked.length} × ${escapeHtml(value)}</span><button type="button" class="jflo-btn primary" id="playStack">Play ${picked.length} card${picked.length === 1 ? "" : "s"}</button><button type="button" class="jflo-btn" id="clearStack">Cancel</button>`;
        box.append(row, bar);
      } else {
        const controls = document.createElement("div");
        controls.className = "jflo-controls";
        controls.innerHTML = `<button class="jflo-btn primary" id="drawBtn" ${myTurn && !view.hasDrawnThisTurn ? "" : "disabled"}>${view.pendingDraw ? "Draw " + view.pendingDraw : "Draw"}</button><button class="jflo-btn" id="passBtn" ${myTurn && view.hasDrawnThisTurn ? "" : "disabled"}>Keep Card &amp; End Turn</button><button class="jflo-btn uno" id="unoBtn" type="button">${unoArmed ? "UNO Armed ✓" : "Arm UNO"}</button>`;
        box.append(row, controls);
      }
      handBox.append(box);
      const drawBtn = document.getElementById("drawBtn");
      const passBtn = document.getElementById("passBtn");
      const unoBtn = document.getElementById("unoBtn");
      const playStack = document.getElementById("playStack");
      const clearStack = document.getElementById("clearStack");
      if (drawBtn) drawBtn.onclick = () => act({ action: "draw" });
      if (passBtn) passBtn.onclick = () => act({ action: "pass" });
      if (unoBtn) unoBtn.onclick = () => { unoArmed = !unoArmed; if (hand.length === 1) act({ action: "uno" }); else paint(); };
      if (playStack) playStack.onclick = () => { const ids = picked.slice(); picked = []; act({ action: "play", cardIds: ids, declareUno: unoArmed }); };
      if (clearStack) clearStack.onclick = () => { picked = []; paint(); };
    } else {
      handBox.innerHTML = `<div class="jflo-watching"><strong>👁 WATCHING</strong><span>You're watching this table live. Hands stay on the server.</span></div>`;
    }
    const reacts = document.getElementById("reacts");
    for (const emoji of REACTIONS) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = emoji;
      button.onclick = async () => { await api(`${base}/tables/${id}/react`, { method: "POST", body: JSON.stringify({ emoji }) }); playSound("play"); };
      reacts.append(button);
    }
    document.getElementById("soundBtn").onclick = () => { soundOn = !soundOn; setMuted(!soundOn); if (soundOn) { unlockSounds(); playSound("play"); } paint(); };
    shell.querySelectorAll("[data-catch]").forEach((button) => { button.onclick = () => act({ action: "catch", targetId: button.dataset.catch }); });
    const form = document.getElementById("chatForm");
    form.onsubmit = async (event) => {
      event.preventDefault();
      const input = document.getElementById("chatInput");
      if (!input.value.trim()) return;
      await api(`${base}/tables/${id}/chat`, { method: "POST", body: JSON.stringify({ text: input.value }) });
      input.value = "";
      loadChat();
    };
    const grid = document.getElementById("glowGrid");
    if (grid) {
      for (const [key, label] of [["pink", "JFLO Pink"], ["purple", "Royal Purple"], ["ice", "Ice Blue"], ["gold", "Crown Gold"]]) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = glow === key ? "selected" : "";
        button.textContent = label;
        button.onclick = () => {
          glow = key;
          try { localStorage.setItem("jflo-cosmetic", key); } catch { /* ignore */ }
          paint();
        };
        grid.append(button);
      }
    }
    if (!dealt && view.phase === "PLAYING") {
      dealt = true;
      const from = rectOf(document.getElementById("drawStack"));
      document.querySelectorAll(".jflo-hand-slot").forEach((el, index) => flipFrom(el, from, { delay: 40 * index, scale: 0.6 }));
      document.querySelectorAll("[data-seat]").forEach((el, index) => flyBack(from, rectOf(el), index * 45));
      flipFrom(document.querySelector(".jflo-discard-wrap"), from, { delay: 280, flip: true });
    }
    if (view.phase === "FINISHED") showWin(shell);
    loadChat();
  }

  function onCard(card, hand, myTurn) {
    if (!myTurn || !view) return;
    const mates = hand.filter((other) => other.id !== card.id && other.color && other.value === card.value && /^[0-9]$/.test(card.value));
    if (picked.length) {
      const first = hand.find((item) => item.id === picked[0]);
      if (first && card.color && card.value === first.value) {
        picked = picked.includes(card.id) ? picked.filter((item) => item !== card.id) : [...picked, card.id];
        paint();
        return;
      }
    }
    if (!playable(card, view)) return;
    if (card.color == null) { openColors(card.id); return; }
    if (!view.hasDrawnThisTurn && mates.length) { picked = [card.id]; paint(); return; }
    act({ action: "play", cardId: card.id, declareUno: unoArmed || hand.length === 2 });
  }

  function showWin(shell) {
    const won = view.winnerUserId === me.id;
    const wrap = document.createElement("div");
    wrap.className = `jflo-win ${won ? "jflo-win-gold" : "jflo-win-other"}`;
    wrap.setAttribute("role", "dialog");
    wrap.innerHTML = won
      ? `<div class="jflo-win-dim"></div><div class="jflo-win-rays"></div><canvas class="jflo-win-fx"></canvas><div class="jflo-win-content"><div class="jflo-win-trophy">🏆</div><div class="jflo-win-shine"><div class="jflo-win-big">YOU WIN!</div></div><div class="jflo-win-actions"><a href="/play/uno">Back to Play</a><button type="button" id="hideWin">See the table</button></div></div>`
      : `<div class="jflo-win-dim"></div><div class="jflo-win-content"><div class="jflo-win-who"><b>${escapeHtml(view.winnerName || "Someone")} wins!</b></div><div class="jflo-win-msg2">Good game.</div><div class="jflo-win-actions"><a href="/play/uno">Back to Play</a><button type="button" id="hideWin">See the table</button></div></div>`;
    shell.append(wrap);
    document.getElementById("hideWin").onclick = () => wrap.remove();
    const canvas = wrap.querySelector("canvas");
    if (won && canvas && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const ctx2 = canvas.getContext("2d");
      const dpr = window.devicePixelRatio || 1;
      canvas.width = window.innerWidth * dpr;
      canvas.height = window.innerHeight * dpr;
      ctx2.scale(dpr, dpr);
      const bits = Array.from({ length: 80 }, () => ({ x: Math.random() * window.innerWidth, y: -20, v: 2 + Math.random() * 3, c: ["#ffd34d", "#f24f9a", "#fff", "#35ca6b"][Math.floor(Math.random() * 4)] }));
      let frame = 0;
      const tick = () => {
        ctx2.clearRect(0, 0, window.innerWidth, window.innerHeight);
        for (const bit of bits) { bit.y += bit.v; ctx2.fillStyle = bit.c; ctx2.fillRect(bit.x, bit.y, 6, 10); }
        if (++frame < 180 && wrap.isConnected) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }
  }

  function openColors(cardId) {
    const layer = document.getElementById("colorPick");
    const box = document.getElementById("colorBtns");
    box.innerHTML = "";
    for (const color of COLORS) {
      const button = document.createElement("button");
      button.className = "jflo-btn";
      button.textContent = color;
      button.style.background = COLOR_HEX[color];
      button.onclick = () => { layer.style.display = "none"; act({ action: "play", cardId, color, declareUno: unoArmed }); };
      box.append(button);
    }
    layer.style.display = "grid";
  }

  async function loadChat() {
    const res = await api(`${base}/tables/${id}/chat`);
    if (!res.ok) return;
    const data = await res.json();
    const log = document.getElementById("chatLog");
    if (!log) return;
    log.innerHTML = (data.messages || []).map((row) => `<div class="jflo-log-row"><b>${escapeHtml(row.username)}</b> ${escapeHtml(row.body)}</div>`).join("") || `<div class="jflo-log-empty">Say something.</div>`;
  }

  async function load() {
    const res = await api(`${base}/match/${id}`);
    const next = await res.json();
    if (view && next.updatedAt === view.updatedAt && next.phase === view.phase) { view = next; return; }
    const wasTurn = view?.you && view.players[view.turnIndex]?.userId === view.you.userId;
    view = next;
    paint();
    const myTurn = view.you && view.players[view.turnIndex]?.userId === view.you.userId;
    if (myTurn && !wasTurn && view.phase === "PLAYING") playSound("yourTurn");
  }

  async function act(body) {
    const res = await api(`${base}/match/${id}`, { method: "POST", body: JSON.stringify(body) });
    const data = await res.json();
    if (!res.ok) {
      notice.hidden = false;
      notice.textContent = data.error || "That move was refused.";
      playSound("error");
      return;
    }
    notice.hidden = true;
    if (body.action === "play") playSound(body.color ? "wild" : "play");
    if (body.action === "draw") playSound("draw");
    if (body.action === "uno") playSound("uno");
    view = data;
    paint();
  }

  await load();
  connectLobby(ctx.game.id, (event) => { if (event.type === "uno" && event.runId === id) load(); });
  setInterval(() => { if (view?.phase === "PLAYING") load(); }, 1500);
}
