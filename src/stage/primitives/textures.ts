import { CanvasTexture, SRGBColorSpace, type Texture } from "three";

const cache = new Map<string, Texture>();

function paint(key: string, draw: (ctx: CanvasRenderingContext2D, width: number, height: number) => void, width: number, height: number) {
  const cached = cache.get(key);
  if (cached) return cached;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas");
  draw(ctx, width, height);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.needsUpdate = true;
  cache.set(key, texture);
  return texture;
}

export function cardFaceTexture(rank: string, suit: string) {
  const red = suit === "♥" || suit === "♦";
  return paint(`face:${rank}${suit}`, (ctx, width, height) => {
    ctx.fillStyle = "#fff7fb";
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = "#ff2d8d";
    ctx.lineWidth = 10;
    ctx.strokeRect(8, 8, width - 16, height - 16);
    ctx.fillStyle = red ? "#d0124a" : "#1a1020";
    ctx.font = "700 54px Nunito, sans-serif";
    ctx.fillText(rank, 22, 64);
    ctx.font = "64px serif";
    ctx.fillText(suit, 22, 130);
    ctx.font = "700 120px serif";
    ctx.textAlign = "center";
    ctx.fillText(suit, width / 2, height / 2 + 40);
  }, 256, 360);
}

export function cardBackTexture() {
  return paint("back", (ctx, width, height) => {
    ctx.fillStyle = "#140610";
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = "#ff2d8d";
    ctx.lineWidth = 12;
    ctx.strokeRect(14, 14, width - 28, height - 28);
    for (let y = 40; y < height; y += 28) {
      ctx.strokeStyle = "rgba(255, 45, 141, 0.35)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(28, y);
      ctx.lineTo(width - 28, y);
      ctx.stroke();
    }
    ctx.fillStyle = "#f5c451";
    ctx.font = "700 42px Oswald, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("JFLO", width / 2, height / 2);
  }, 256, 360);
}
