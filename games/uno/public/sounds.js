// Synthesized table sounds from JFLO-UNO src/lib/sounds.ts @ 660c80e3. No audio files.

const STORAGE_KEY = "jflo-sound-muted";
let ctx = null;
let master = null;
let muted = false;
try { muted = localStorage.getItem(STORAGE_KEY) === "1"; } catch { /* private mode */ }

function audio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.55;
    master.connect(ctx.destination);
  }
  return ctx;
}

export function unlockSounds() {
  const c = audio();
  if (c && c.state === "suspended") c.resume().catch(() => {});
}

export function isMuted() { return muted; }

export function setMuted(value) {
  muted = value;
  try { localStorage.setItem(STORAGE_KEY, value ? "1" : "0"); } catch { /* ignore */ }
}

function tone(freq, start, dur, opts = {}) {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = opts.type || "sine";
  osc.frequency.setValueAtTime(freq, start);
  if (opts.slideTo) osc.frequency.exponentialRampToValueAtTime(opts.slideTo, start + dur);
  const vol = opts.vol ?? 0.25;
  g.gain.setValueAtTime(0.0001, start);
  g.gain.exponentialRampToValueAtTime(vol, start + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  osc.connect(g).connect(master);
  osc.start(start);
  osc.stop(start + dur + 0.05);
}

function noise(start, dur, opts = {}) {
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2.2;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const filter = ctx.createBiquadFilter();
  filter.type = opts.type || "bandpass";
  filter.frequency.value = opts.freq ?? 1800;
  filter.Q.value = opts.q ?? 0.9;
  const g = ctx.createGain();
  g.gain.value = opts.vol ?? 0.5;
  src.connect(filter).connect(g).connect(master);
  src.start(start);
}

export function playSound(name) {
  if (muted) return;
  const c = audio();
  if (!c || c.state !== "running" || !master) return;
  const t = c.currentTime + 0.01;
  if (name === "play") { noise(t, 0.09, { freq: 1400, q: 0.7, vol: 0.7 }); tone(180, t, 0.08, { type: "triangle", vol: 0.18, slideTo: 90 }); }
  else if (name === "action") { noise(t, 0.09, { freq: 1400, vol: 0.7 }); tone(520, t + 0.04, 0.12, { type: "square", vol: 0.07 }); tone(780, t + 0.1, 0.14, { type: "square", vol: 0.07 }); }
  else if (name === "wild") { noise(t, 0.1, { freq: 1300, vol: 0.7 }); [523, 659, 784, 1047].forEach((f, i) => tone(f, t + 0.05 + i * 0.05, 0.22, { type: "triangle", vol: 0.12 })); }
  else if (name === "draw") noise(t, 0.16, { freq: 3200, q: 0.6, vol: 0.35, type: "highpass" });
  else if (name === "yourTurn") { tone(660, t, 0.16, { vol: 0.16 }); tone(990, t + 0.12, 0.26, { vol: 0.16 }); }
  else if (name === "uno") [784, 988, 1175, 1568].forEach((f, i) => tone(f, t + i * 0.07, 0.2, { type: "sawtooth", vol: 0.07 }));
  else if (name === "win") { [523, 659, 784].forEach((f, i) => tone(f, t + i * 0.12, 0.25, { type: "triangle", vol: 0.16 })); tone(1047, t + 0.36, 0.7, { type: "triangle", vol: 0.18 }); }
  else if (name === "deal") noise(t, 0.05, { freq: 2600, q: 0.9, vol: 0.28 });
  else if (name === "error") tone(150, t, 0.14, { type: "square", vol: 0.06 });
}
