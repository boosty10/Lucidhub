// Card motion from JFLO-UNO src/lib/tableFx.ts @ 660c80e3.

const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const center = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

export function flipFrom(el, from, opts = {}) {
  if (!el || !from || reduced()) return;
  const to = el.getBoundingClientRect();
  const a = center(from);
  const b = center(to);
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  if (Math.abs(dx) < 2 && Math.abs(dy) < 2 && !opts.flip) return;
  const s = opts.scale ?? 0.7;
  el.animate(
    [
      { transform: `translate(${dx}px, ${dy}px) scale(${s}) rotate(${opts.spin ?? 0}deg)${opts.flip ? " rotateY(180deg)" : ""}`, opacity: 0.6 },
      { transform: `translate(${dx * 0.1}px, ${dy * 0.1 - 14}px) scale(1.12) rotate(${(opts.spin ?? 0) / 3}deg)`, opacity: 1, offset: 0.75 },
      { transform: "none", opacity: 1 },
    ],
    { duration: opts.duration ?? 420, delay: opts.delay ?? 0, easing: "cubic-bezier(.2,.8,.3,1)", fill: "backwards" },
  );
}

export function flyBack(from, to, delay = 0) {
  if (!from || !to || reduced()) return;
  const a = center(from);
  const b = center(to);
  const el = document.createElement("div");
  el.className = "jflo-fly-back";
  el.style.left = `${a.x - 22}px`;
  el.style.top = `${a.y - 32}px`;
  document.body.appendChild(el);
  const anim = el.animate(
    [
      { transform: "translate(0,0) rotate(0deg) scale(1)", opacity: 0 },
      { opacity: 1, offset: 0.1 },
      { transform: `translate(${b.x - a.x}px, ${b.y - a.y}px) rotate(${Math.random() * 40 - 20}deg) scale(.7)`, opacity: 0.85 },
    ],
    { duration: 340, delay, easing: "cubic-bezier(.2,.8,.3,1)", fill: "both" },
  );
  anim.onfinish = () => el.remove();
}

export function rectOf(el) {
  return el ? el.getBoundingClientRect() : null;
}
