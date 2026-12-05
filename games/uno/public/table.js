import { api, connectLobby, context, escapeHtml, header, bindLogout } from "/platform/hub-ui.js";

const COLORS = [
  ["RED", "Red"],
  ["YELLOW", "Yellow"],
  ["GREEN", "Green"],
  ["BLUE", "Blue"],
];

function label(card) {
  if (!card) return "";
  if (card.value === "SKIP") return "Skip";
  if (card.value === "REVERSE") return "Rev";
  if (card.value === "DRAW_TWO") return "+2";
  if (card.value === "WILD") return "Wild";
  if (card.value === "WILD_DRAW_FOUR") return "+4";
  return card.value;
}

function playable(card, view) {
  if (!view || view.phase !== "PLAYING") return false;
  if (view.pendingDraw > 0) {
    return view.pendingDrawType === "DRAW_TWO" ? card.value === "DRAW_TWO" : card.value === "WILD_DRAW_FOUR";
  }
  if (view.hasDrawnThisTurn && view.you?.drawnCardId && card.id !== view.you.drawnCardId) return false;
  if (card.color == null) return true;
  if (card.color === view.currentColor) return true;
  if (view.topCard && view.topCard.color && card.value === view.topCard.value) return true;
  return false;
}

function face(card, extra) {
  const kind = card.color || "WILD";
  return `<span class="card ${kind}${extra || ""}">
    <span class="corner">${escapeHtml(label(card))}</span>
    <strong>${escapeHtml(label(card))}</strong>
    <span class="corner end">${escapeHtml(label(card))}</span>
  </span>`;
}

function cardHtml(card, hot) {
  const kind = card.color || "WILD";
  return `<button type="button" class="card ${kind}${hot ? " hot" : " dim"}" data-card="${escapeHtml(card.id)}" data-wild="${card.color == null ? "1" : ""}" ${hot ? "" : "disabled"}>
    <span class="corner">${escapeHtml(label(card))}</span>
    <strong>${escapeHtml(label(card))}</strong>
    <span class="corner end">${escapeHtml(label(card))}</span>
  </button>`;
}

function sortHand(hand) {
  const order = { RED: 0, YELLOW: 1, GREEN: 2, BLUE: 3 };
  return [...hand].sort((a, b) => (order[a.color] ?? 4) - (order[b.color] ?? 4) || String(a.value).localeCompare(String(b.value)));
}

export async function mountTable(root) {
  const ctx = await context();
  const id = location.pathname.split("/").filter(Boolean).pop();
  const base = "/api/play/" + ctx.game.id;
  const meRes = await api(base + "/me");
  const me = await meRes.json();
  if (!me || me.error) {
    location.href = ctx.prefix;
    return;
  }
  const headerHost = document.getElementById("header");
  if (headerHost) {
    headerHost.innerHTML = header(me, "duck", ctx);
    bindLogout();
  }
  let view = null;
  let sayUno = true;
  const notice = document.getElementById("notice");

  function paint() {
    if (!view || view.error) {
      root.innerHTML = `<p class="error">${escapeHtml(view?.error || "This table is not here anymore.")}</p><p><a class="secondary" href="${ctx.prefix}">Back to UNO</a></p>`;
      return;
    }
    const mine = view.you;
    const turn = view.players[view.turnIndex];
    const yourTurn = mine && turn && turn.userId === mine.userId && view.phase === "PLAYING";
    const left = view.turnEndsAt ? Math.max(0, Math.ceil((view.turnEndsAt - Date.now()) / 1000)) : null;
    const opponents = view.players
      .map((player) => {
        const count = Math.min(player.handCount, 10);
        const backs = Array.from({ length: count }, () => "<i></i>").join("");
        const catchable = view.phase === "PLAYING" && mine && player.userId !== mine.userId && player.handCount === 1 && !player.saidUno;
        return `<article class="seat${turn && turn.userId === player.userId ? " turn" : ""}">
          <strong>${escapeHtml(player.username)}${player.userId === me.id ? " · you" : ""}</strong>
          <small>${player.handCount} card${player.handCount === 1 ? "" : "s"}${player.saidUno ? " · UNO" : ""}</small>
          <div class="mini" aria-hidden="true">${backs}</div>
          ${catchable ? `<button type="button" class="secondary" data-catch="${escapeHtml(player.userId)}">Catch</button>` : ""}
        </article>`;
      })
      .join("");
    const top = view.topCard ? face(view.topCard) : `<div class="card-back">UNO</div>`;
    const hand = mine ? sortHand(mine.hand).map((card) => cardHtml(card, yourTurn && playable(card, view))).join("") : `<p class="hint">You are watching this table.</p>`;
    const pending = view.pendingDraw > 0 ? `<p class="banner">Draw ${view.pendingDraw} or stack another ${view.pendingDrawType === "DRAW_TWO" ? "+2" : "+4"}.</p>` : "";
    const finished = view.phase === "FINISHED";
    const places = (view.placed || []).map((row) => `<li>${row.place}. ${escapeHtml(row.username)}</li>`).join("");
    root.innerHTML = `
      <div class="status-line">
        <div><div class="kicker"><i></i> ${escapeHtml(view.title || "JFLO UNO")}</div><strong>${finished ? "Game over" : yourTurn ? "Your turn" : turn ? escapeHtml(turn.username) + "'s turn" : "Waiting"}</strong></div>
        <div class="clock">${view.phase === "PLAYING" && left != null ? left + "s" : view.direction === -1 ? "Counterclockwise" : "Clockwise"}</div>
      </div>
      ${pending}
      <section class="felt">
        <div class="opp-row">${opponents}</div>
        <div class="pile-row">
          <div class="pile"><button type="button" class="card-back" id="drawPile" ${yourTurn ? "" : "disabled"}>UNO</button><p>${view.drawPileCount} left</p></div>
          <div class="pile">${top}<p>${escapeHtml(view.currentColor || "")} to match</p></div>
        </div>
      </section>
      <div class="hand" id="hand">${hand}</div>
      <div class="actions">
        <button type="button" class="primary" id="drawBtn" ${yourTurn && !view.hasDrawnThisTurn ? "" : "disabled"}>Draw</button>
        <button type="button" class="secondary" id="passBtn" ${yourTurn && view.hasDrawnThisTurn ? "" : "disabled"}>Keep</button>
        <label class="hint"><input type="checkbox" id="sayUno" ${sayUno ? "checked" : ""}> Say UNO when this leaves me one card</label>
      </div>
      <div class="log">${(view.log || []).slice().reverse().map((line) => `<p>${escapeHtml(line.message)}</p>`).join("")}</div>
      <div class="overlay" id="winner" ${finished ? "" : "hidden"}>
        <div class="panel">
          <div class="kicker">Table closed</div>
          <h2>Winner</h2>
          <p class="winner-name">${escapeHtml(view.winnerName || "Nobody")}</p>
          <ol>${places}</ol>
          <p><a class="primary" href="${ctx.prefix}">Back to UNO</a></p>
        </div>
      </div>
      <div class="overlay" id="colorPick" hidden>
        <div class="panel">
          <h2>Pick a color</h2>
          <div class="colors">${COLORS.map(([id, name]) => `<button type="button" class="card ${id}" data-color="${id}"><strong>${name}</strong></button>`).join("")}</div>
          <p><button type="button" class="secondary" id="cancelColor">Cancel</button></p>
        </div>
      </div>`;
    const box = document.getElementById("sayUno");
    if (box) box.onchange = () => { sayUno = box.checked; };
    document.getElementById("drawBtn").onclick = () => act({ action: "draw" });
    document.getElementById("passBtn").onclick = () => act({ action: "pass" });
    document.getElementById("drawPile").onclick = () => { if (yourTurn) act({ action: "draw" }); };
    root.querySelectorAll("[data-card]").forEach((button) => {
      button.onclick = () => {
        if (!yourTurn || button.disabled) return;
        const payload = { action: "play", cardId: button.dataset.card, declareUno: sayUno };
        if (button.dataset.wild === "1") {
          document.getElementById("colorPick").hidden = false;
          document.querySelectorAll("[data-color]").forEach((color) => {
            color.onclick = () => {
              document.getElementById("colorPick").hidden = true;
              act({ ...payload, color: color.dataset.color });
            };
          });
          document.getElementById("cancelColor").onclick = () => { document.getElementById("colorPick").hidden = true; };
          return;
        }
        act(payload);
      };
    });
    root.querySelectorAll("[data-catch]").forEach((button) => {
      button.onclick = () => act({ action: "catch", targetId: button.dataset.catch });
    });
  }

  async function load() {
    const res = await api(`${base}/match/${id}`);
    view = await res.json();
    paint();
  }

  async function act(body) {
    const res = await api(`${base}/match/${id}`, { method: "POST", body: JSON.stringify(body) });
    const data = await res.json();
    if (!res.ok) {
      notice.hidden = false;
      notice.textContent = data.error || "That move was refused.";
      return;
    }
    notice.hidden = true;
    view = data;
    paint();
  }

  await load();
  connectLobby(ctx.game.id, (event) => {
    if (event.type === "uno" && event.runId === id) load();
  });
  setInterval(() => {
    if (view?.phase === "PLAYING") {
      const clock = root.querySelector(".clock");
      if (clock && view.turnEndsAt) clock.textContent = Math.max(0, Math.ceil((view.turnEndsAt - Date.now()) / 1000)) + "s";
    }
  }, 250);
  setInterval(() => { if (view?.phase === "PLAYING") load(); }, 2000);
}
