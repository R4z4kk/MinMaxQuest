import { mkdirSync, writeFileSync } from "node:fs";

// White nine-slice shapes, tinted in game by addon/src/ui/skin.ts. Radius and spread must match its margins.
const OUT_DIR = "media/ui";
const PANEL = { size: 64, radius: 10 };
const CARD = { size: 32, radius: 5 };
const SHADOW_SPREAD = 14;
const SHADOW_ALPHA = 0.5;

type Alpha = (distance: number) => number;

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

// Signed distance to a centred rounded square: negative inside.
function roundedDistance(x: number, y: number, size: number, inset: number, radius: number): number {
  const half = size / 2 - inset - radius;
  const qx = Math.abs(x - size / 2) - half;
  const qy = Math.abs(y - size / 2) - half;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
}

const fill: Alpha = (d) => clamp01(0.5 - d);
const ring: Alpha = (d) => clamp01(0.5 - d) * clamp01(d + 1.5);
// Hollow, so a see-through panel is not darkened by its own shadow.
const shadow: Alpha = (d) => clamp01(d + 0.5) * SHADOW_ALPHA * Math.pow(clamp01(1 - d / SHADOW_SPREAD), 2);

function tga(size: number, inset: number, radius: number, rgb: number, alpha: Alpha): Buffer {
  const out = Buffer.alloc(18 + size * size * 4, rgb);
  out.fill(0, 0, 18);
  out[2] = 2;
  out.writeUInt16LE(size, 12);
  out.writeUInt16LE(size, 14);
  out[16] = 32;
  out[17] = 0x28;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = roundedDistance(x + 0.5, y + 0.5, size, inset, radius);
      out[18 + (y * size + x) * 4 + 3] = Math.round(alpha(d) * 255);
    }
  }
  return out;
}

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(`${OUT_DIR}/panel.tga`, tga(PANEL.size, 0, PANEL.radius, 255, fill));
writeFileSync(`${OUT_DIR}/panel-edge.tga`, tga(PANEL.size, 0, PANEL.radius, 255, ring));
writeFileSync(`${OUT_DIR}/panel-shadow.tga`, tga(PANEL.size, SHADOW_SPREAD, PANEL.radius, 0, shadow));
writeFileSync(`${OUT_DIR}/card.tga`, tga(CARD.size, 0, CARD.radius, 255, fill));
writeFileSync(`${OUT_DIR}/card-edge.tga`, tga(CARD.size, 0, CARD.radius, 255, ring));
