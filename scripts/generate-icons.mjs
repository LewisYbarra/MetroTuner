import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ICONS_DIR = path.resolve(__dirname, '..', 'icons');

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);

  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);

  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // no filter
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const compressed = deflateSync(raw, { level: 9 });

  return Buffer.concat([
    signature,
    createChunk('IHDR', ihdr),
    createChunk('IDAT', compressed),
    createChunk('IEND', Buffer.alloc(0)),
  ]);
}

function blendPixel(rgba, width, x, y, r, g, b, a = 1) {
  if (a <= 0) return;
  const idx = (y * width + x) * 4;
  const dstA = rgba[idx + 3] / 255;
  const outA = a + dstA * (1 - a);
  if (outA <= 0) return;
  rgba[idx] = Math.round((r * a + rgba[idx] * dstA * (1 - a)) / outA);
  rgba[idx + 1] = Math.round((g * a + rgba[idx + 1] * dstA * (1 - a)) / outA);
  rgba[idx + 2] = Math.round((b * a + rgba[idx + 2] * dstA * (1 - a)) / outA);
  rgba[idx + 3] = Math.round(outA * 255);
}

function roundedRectSdf(px, py, cx, cy, halfW, halfH, radius) {
  const dx = Math.abs(px - cx) - halfW + radius;
  const dy = Math.abs(py - cy) - halfH + radius;
  const ox = Math.max(dx, 0);
  const oy = Math.max(dy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(dx, dy), 0) - radius;
}

function coverageFromSdf(dist) {
  return Math.max(0, Math.min(1, 0.5 - dist));
}

function renderIcon(size, { maskable = false } = {}) {
  const rgba = Buffer.alloc(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;
  const scale = maskable ? 0.72 : 1.0;

  // Solid flat background (#0d0f14)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (maskable) {
        blendPixel(rgba, size, x, y, 13, 15, 20, 1);
      } else {
        const bgDist = roundedRectSdf(x + 0.5, y + 0.5, cx, cy, size * 0.5, size * 0.5, size * 0.22);
        const bgAlpha = coverageFromSdf(bgDist);
        blendPixel(rgba, size, x, y, 13, 15, 20, bgAlpha);
      }
    }
  }

  // Symmetrical white horizontal segments separated from the center green circle
  const dotR = size * 0.165 * scale;
  const gap = size * 0.055 * scale;
  const outerHalfW = size * 0.375 * scale;
  const innerOffset = dotR + gap;
  const segHalfW = (outerHalfW - innerOffset) / 2;
  const barHalfH = size * 0.022 * scale;
  const segCenters = [cx - (innerOffset + segHalfW), cx + (innerOffset + segHalfW)];

  for (const segCx of segCenters) {
    const bMinX = Math.max(0, Math.floor(segCx - segHalfW - 2));
    const bMaxX = Math.min(size - 1, Math.ceil(segCx + segHalfW + 2));
    const bMinY = Math.max(0, Math.floor(cy - barHalfH - 2));
    const bMaxY = Math.min(size - 1, Math.ceil(cy + barHalfH + 2));

    for (let y = bMinY; y <= bMaxY; y++) {
      for (let x = bMinX; x <= bMaxX; x++) {
        const d = roundedRectSdf(x + 0.5, y + 0.5, segCx, cy, segHalfW, barHalfH, barHalfH);
        const a = coverageFromSdf(d);
        if (a > 0) {
          blendPixel(rgba, size, x, y, 255, 255, 255, a);
        }
      }
    }
  }

  // Centered green dot
  const dMinX = Math.max(0, Math.floor(cx - dotR - 2));
  const dMaxX = Math.min(size - 1, Math.ceil(cx + dotR + 2));
  const dMinY = Math.max(0, Math.floor(cy - dotR - 2));
  const dMaxY = Math.min(size - 1, Math.ceil(cy + dotR + 2));

  for (let y = dMinY; y <= dMaxY; y++) {
    for (let x = dMinX; x <= dMaxX; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) - dotR;
      const a = coverageFromSdf(d);
      if (a > 0) {
        blendPixel(rgba, size, x, y, 34, 197, 94, a);
      }
    }
  }

  return encodePng(size, size, rgba);
}

const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="112" fill="#0d0f14"/>
  <rect x="64" y="245" width="80" height="22" rx="11" fill="#ffffff"/>
  <rect x="368" y="245" width="80" height="22" rx="11" fill="#ffffff"/>
  <circle cx="256" cy="256" r="84" fill="#22c55e"/>
</svg>
`;

mkdirSync(ICONS_DIR, { recursive: true });
writeFileSync(path.join(ICONS_DIR, 'icon.svg'), ICON_SVG, 'utf8');
writeFileSync(path.join(ICONS_DIR, 'icon-192.png'), renderIcon(192));
writeFileSync(path.join(ICONS_DIR, 'icon-512.png'), renderIcon(512));
writeFileSync(path.join(ICONS_DIR, 'icon-maskable-512.png'), renderIcon(512, { maskable: true }));
writeFileSync(path.join(ICONS_DIR, 'apple-touch-icon.png'), renderIcon(180));

console.log('Iconos generados en:', ICONS_DIR);
