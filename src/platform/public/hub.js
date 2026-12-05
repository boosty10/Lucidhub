import { api } from "/platform/hub-ui.js";

const toggle = document.getElementById("navToggle");
const scrim = document.getElementById("scrim");

function setNav(open) {
  document.body.classList.toggle("nav-open", open);
  toggle?.setAttribute("aria-expanded", open ? "true" : "false");
}

toggle?.addEventListener("click", () => setNav(!document.body.classList.contains("nav-open")));
scrim?.addEventListener("click", () => setNav(false));
document.getElementById("nav")?.querySelectorAll("a").forEach((link) => link.addEventListener("click", () => setNav(false)));

const userBtn = document.getElementById("userBtn");
const userMenu = document.getElementById("userMenu");

function setMenu(open) {
  if (!userMenu || !userBtn) return;
  if (open) userMenu.removeAttribute("hidden");
  else userMenu.setAttribute("hidden", "");
  userBtn.setAttribute("aria-expanded", open ? "true" : "false");
}

userBtn?.addEventListener("click", () => setMenu(userMenu?.hasAttribute("hidden") ?? false));
document.addEventListener("click", (event) => {
  if (!userMenu || userMenu.hasAttribute("hidden")) return;
  const target = event.target;
  if (target instanceof Node && (userBtn?.contains(target) || userMenu.contains(target))) return;
  setMenu(false);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    setNav(false);
    setMenu(false);
  }
});

document.getElementById("logout")?.addEventListener("click", async () => {
  await api("/auth/logout", { method: "POST", body: "{}" });
  location.href = "/play";
});

document.querySelectorAll("[data-notify]").forEach((button) => {
  button.addEventListener("click", async () => {
    const on = button.getAttribute("data-notify") !== "on";
    button.setAttribute("disabled", "");
    const res = await api("/api/play/notify", { method: "POST", body: JSON.stringify({ on }) });
    button.removeAttribute("disabled");
    if (!res.ok) return;
    document.querySelectorAll("[data-notify]").forEach((other) => {
      other.setAttribute("data-notify", on ? "on" : "off");
      const next = on ? other.getAttribute("data-on") : other.getAttribute("data-off");
      if (next) other.textContent = next;
    });
  });
});

const form = document.getElementById("nameForm");
form?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = document.getElementById("displayName");
  const status = document.getElementById("nameStatus");
  if (!(input instanceof HTMLInputElement) || !status) return;
  const res = await api("/api/play/me", { method: "POST", body: JSON.stringify({ displayName: input.value }) });
  if (!res.ok) {
    status.textContent = "Could not save that name.";
    return;
  }
  const me = await res.json();
  status.textContent = "Saved.";
  const label = document.getElementById("userLabel");
  if (label) label.textContent = me.displayName || input.value;
  const title = document.getElementById("profileName");
  if (title) title.textContent = me.displayName || input.value;
});

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}

const more = document.getElementById("boardMore");
more?.addEventListener("click", async () => {
  const offset = Number(more.getAttribute("data-offset") || "0");
  const q = more.getAttribute("data-q") || new URLSearchParams(location.search).get("q") || "";
  const params = new URLSearchParams({ offset: String(offset), limit: "40" });
  if (q) params.set("q", q);
  const res = await api(`/api/play/hub?${params}`);
  if (!res.ok) return;
  const data = await res.json();
  const rows = data.board?.rows || [];
  const list = document.getElementById("boardRows");
  if (!list) return;
  list.insertAdjacentHTML(
    "beforeend",
    rows
      .map((row) => {
        const medal = row.rank <= 3 ? `m${row.rank}` : "mn";
        const mark = row.rank <= 3 ? `#${row.rank}` : String(row.rank);
        const points = new Intl.NumberFormat("en-US").format(row.points || 0);
        return `<article class="board-row" data-rank="${row.rank}"><span class="medal ${medal}">${mark}</span><img src="${escapeHtml(row.avatar)}" alt="" width="36" height="36"><strong>${escapeHtml(row.name)}</strong><span class="pts">${points} pts</span></article>`;
      })
      .join(""),
  );
  const next = offset + rows.length;
  if (!rows.length || next >= (data.board?.total || 0)) more.hidden = true;
  else more.setAttribute("data-offset", String(next));
});
