import { writeFileSync } from "node:fs";

// Flat silver glyph drawn to sit beside the client gear (Interface\Buttons\UI-OptionsButton).
const OUT = "media/eye.tga";
const SIZE = 32;
const SAMPLES = 4;
const CENTER = { x: 16, y: 16 };
// Lens of two circles: 28 px wide, 16 px tall.
const LENS_R = 16.25;
const LENS_OFFSET = 8.25;
const OUTLINE_PX = 1.5;
const IRIS_R = 6;
const GLINT = { x: 14, y: 13.5, r: 1.8 };
const SILVER_LIGHT: Rgb = [0xec, 0xec, 0xf2];
const SILVER_DARK: Rgb = [0x8c, 0x8a, 0x9e];
const DARK: Rgb = [0x1b, 0x18, 0x30];

type Rgb = [number, number, number];
type Rgba = [number, number, number, number];

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

// Signed distance to the lens: negative inside.
function lensDistance(x: number, y: number): number {
  const upper = Math.hypot(x - CENTER.x, y - (CENTER.y + LENS_OFFSET)) - LENS_R;
  const lower = Math.hypot(x - CENTER.x, y - (CENTER.y - LENS_OFFSET)) - LENS_R;
  return Math.max(upper, lower);
}

function eyeColor(x: number, y: number): Rgba | null {
  const d = lensDistance(x, y);
  if (d > OUTLINE_PX) return null;
  if (d > 0) return [...DARK, 1];
  if (Math.hypot(x - GLINT.x, y - GLINT.y) <= GLINT.r) return [...SILVER_LIGHT, 1];
  if (Math.hypot(x - CENTER.x, y - CENTER.y) <= IRIS_R) return [...DARK, 1];
  const t = clamp01((y - (CENTER.y - 8)) / 16);
  return [...mix(SILVER_LIGHT, SILVER_DARK, t), 1];
}

function supersampled(): Rgba[] {
  const out: Rgba[] = [];
  for (let py = 0; py < SIZE; py++) {
    for (let px = 0; px < SIZE; px++) {
      const sum = [0, 0, 0, 0];
      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          const c = eyeColor(px + (sx + 0.5) / SAMPLES, py + (sy + 0.5) / SAMPLES);
          if (c == null) continue;
          for (let i = 0; i < 3; i++) sum[i] += c[i] * c[3];
          sum[3] += c[3];
        }
      }
      const a = sum[3];
      out.push(a === 0 ? [0, 0, 0, 0] : [sum[0] / a, sum[1] / a, sum[2] / a, a / (SAMPLES * SAMPLES)]);
    }
  }
  return out;
}

function tga(pixels: Rgba[]): Buffer {
  const out = Buffer.alloc(18 + SIZE * SIZE * 4);
  out[2] = 2;
  out.writeUInt16LE(SIZE, 12);
  out.writeUInt16LE(SIZE, 14);
  out[16] = 32;
  out[17] = 0x28;
  pixels.forEach(([r, g, b, a], i) => {
    const offset = 18 + i * 4;
    out[offset] = Math.round(b);
    out[offset + 1] = Math.round(g);
    out[offset + 2] = Math.round(r);
    out[offset + 3] = Math.round(clamp01(a) * 255);
  });
  return out;
}

writeFileSync(OUT, tga(supersampled()));
