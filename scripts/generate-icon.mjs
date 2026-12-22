/**
 * Generates a crisp, 4x4 supersampled minimalist 256x256 PNG icon (icon.png)
 * for SiYuan's plugin list / marketplace card:
 * - Continuous superellipse squircle in refined satin graphite (#17191f -> #242833)
 * - Subtle 1px top-lit inner hairline border
 * - Crisp pure-white 4-point Antigravity sparkle matching the sidebar icon
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const SIZE = 160;
const SS = 4; // 4x4 supersampling for silky-smooth anti-aliasing
const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE);

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Signed-distance-like test for a sharp 4-point star (exact match to SVG M12 2 L14.6 9.4 L22 12 ...).
 * Polygon vertices in normalized [-1, 1] space around (cx, cy) with outer radius R and inner radius r.
 */
function insideFourPointStar(px, py, cx, cy, outerR, innerR) {
  const x = Math.abs(px - cx);
  const y = Math.abs(py - cy);
  // Symmetric in first quadrant: segments from (0, outerR) -> (innerR, innerR) -> (outerR, 0)
  // Upper-left edge: (0, outerR) to (innerR, innerR) -> line: (outerR - innerR)*x + innerR*y <= outerR*innerR
  // Lower-right edge: (innerR, innerR) to (outerR, 0) -> line: innerR*x + (outerR - innerR)*y <= outerR*innerR
  const a = outerR - innerR;
  const rhs = outerR * innerR;
  if (x <= y) {
    return a * x + innerR * y <= rhs;
  }
  return innerR * x + a * y <= rhs;
}

function samplePixel(fx, fy) {
  // Normalized coordinates in [-1, 1]
  const nx = (fx / SIZE) * 2 - 1;
  const ny = (fy / SIZE) * 2 - 1;

  // Continuous superellipse squircle (Apple / Linear icon geometry)
  const squircleExp = 4.4;
  const margin = 0.88;
  const sq = Math.pow(Math.abs(nx / margin), squircleExp) + Math.pow(Math.abs(ny / margin), squircleExp);
  if (sq > 1.0) {
    return [0, 0, 0, 0];
  }

  // Refined satin charcoal/graphite background with gentle top-left sheen
  const gradT = clamp01((nx * 0.35 + ny * 0.65 + 1) * 0.5);
  let r = lerp(38, 20, gradT);
  let g = lerp(42, 22, gradT);
  let b = lerp(52, 28, gradT);

  // Subtle ambient radial lift behind the star
  const centerDist = Math.hypot(nx, ny);
  const glow = Math.exp(-centerDist * centerDist * 3.8) * 18;
  r += glow * 0.85;
  g += glow * 0.95;
  b += glow * 1.15;

  // Delicate inner hairline rim light along squircle edge
  if (sq > 0.915) {
    const rim = clamp01((sq - 0.915) / 0.085);
    const topLight = clamp01(0.65 - ny * 0.45);
    const rimBoost = rim * (24 + topLight * 34);
    r += rimBoost;
    g += rimBoost;
    b += rimBoost * 1.06;
  }

  // Main crisp white 4-point Antigravity sparkle (exact proportions of sidebar icon: inner/outer = 0.26)
  if (insideFourPointStar(nx, ny, 0, 0, 0.56, 0.145)) {
    // Subtle platinum-white vertical gradient
    const st = clamp01((ny + 0.56) / 1.12);
    r = lerp(255, 228, st);
    g = lerp(255, 234, st);
    b = lerp(255, 244, st);
  } else if (insideFourPointStar(nx, ny, 0.43, -0.41, 0.145, 0.04)) {
    // Tiny secondary accent sparkle in top-right (balanced, understated)
    r = 212;
    g = 224;
    b = 242;
  }

  return [
    Math.min(255, Math.max(0, r)),
    Math.min(255, Math.max(0, g)),
    Math.min(255, Math.max(0, b)),
    255,
  ];
}

for (let y = 0; y < SIZE; y++) {
  const rowStart = y * (SIZE * 4 + 1);
  raw[rowStart] = 0;
  for (let x = 0; x < SIZE; x++) {
    let sr = 0, sg = 0, sb = 0, sa = 0;
    for (let sy = 0; sy < SS; sy++) {
      for (let sx = 0; sx < SS; sx++) {
        const [r, g, b, a] = samplePixel(x + (sx + 0.5) / SS, y + (sy + 0.5) / SS);
        sr += r * (a / 255);
        sg += g * (a / 255);
        sb += b * (a / 255);
        sa += a;
      }
    }
    const samples = SS * SS;
    const avgA = sa / samples;
    const idx = rowStart + 1 + x * 4;
    if (avgA > 0) {
      const alphaNorm = avgA / 255;
      raw[idx] = Math.round(sr / samples / alphaNorm);
      raw[idx + 1] = Math.round(sg / samples / alphaNorm);
      raw[idx + 2] = Math.round(sb / samples / alphaNorm);
      raw[idx + 3] = Math.round(avgA);
    } else {
      raw[idx] = 0;
      raw[idx + 1] = 0;
      raw[idx + 2] = 0;
      raw[idx + 3] = 0;
    }
  }
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8;
ihdr[9] = 6;

const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", ihdr),
  chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);

const outPath = path.join(process.cwd(), "icon.png");
fs.writeFileSync(outPath, png);
console.log(`[icon] Generated minimalist satin-graphite icon at ${outPath} (${png.length} bytes)`);

// Also generate a transparent-background 4-point star PNG (`notify-icon.png`, 128x128)
// in a balanced mid-tone indigo-violet gradient so Windows desktop notifications render crisply
// without a heavy dark square box in BOTH Windows Light and Dark modes.
const NOTIFY_SIZE = 128;
const notifyRaw = Buffer.alloc((NOTIFY_SIZE * 4 + 1) * NOTIFY_SIZE);

function sampleNotifyPixel(fx, fy) {
  const nx = (fx / NOTIFY_SIZE) * 2 - 1;
  const ny = (fy / NOTIFY_SIZE) * 2 - 1;

  if (insideFourPointStar(nx, ny, -0.04, 0.04, 0.86, 0.23)) {
    const t = clamp01((nx * 0.45 + ny * 0.55 + 0.86) / 1.72);
    const r = lerp(74, 134, t);
    const g = lerp(118, 92, t);
    const b = lerp(246, 245, t);
    return [r, g, b, 255];
  }
  if (insideFourPointStar(nx, ny, 0.58, -0.56, 0.24, 0.068)) {
    return [112, 132, 248, 255];
  }
  return [0, 0, 0, 0];
}

for (let y = 0; y < NOTIFY_SIZE; y++) {
  const rowStart = y * (NOTIFY_SIZE * 4 + 1);
  notifyRaw[rowStart] = 0;
  for (let x = 0; x < NOTIFY_SIZE; x++) {
    let sr = 0, sg = 0, sb = 0, sa = 0;
    for (let sy = 0; sy < SS; sy++) {
      for (let sx = 0; sx < SS; sx++) {
        const [r, g, b, a] = sampleNotifyPixel(x + (sx + 0.5) / SS, y + (sy + 0.5) / SS);
        sr += r * (a / 255);
        sg += g * (a / 255);
        sb += b * (a / 255);
        sa += a;
      }
    }
    const samples = SS * SS;
    const avgA = sa / samples;
    const idx = rowStart + 1 + x * 4;
    if (avgA > 0) {
      const alphaNorm = avgA / 255;
      notifyRaw[idx] = Math.round(sr / samples / alphaNorm);
      notifyRaw[idx + 1] = Math.round(sg / samples / alphaNorm);
      notifyRaw[idx + 2] = Math.round(sb / samples / alphaNorm);
      notifyRaw[idx + 3] = Math.round(avgA);
    } else {
      notifyRaw[idx] = 0;
      notifyRaw[idx + 1] = 0;
      notifyRaw[idx + 2] = 0;
      notifyRaw[idx + 3] = 0;
    }
  }
}

const notifyIhdr = Buffer.alloc(13);
notifyIhdr.writeUInt32BE(NOTIFY_SIZE, 0);
notifyIhdr.writeUInt32BE(NOTIFY_SIZE, 4);
notifyIhdr[8] = 8;
notifyIhdr[9] = 6;

const notifyPng = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", notifyIhdr),
  chunk("IDAT", zlib.deflateSync(notifyRaw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);

const notifyOutPath = path.join(process.cwd(), "notify-icon.png");
fs.writeFileSync(notifyOutPath, notifyPng);
console.log(`[icon] Generated transparent star notification icon at ${notifyOutPath} (${notifyPng.length} bytes)`);
