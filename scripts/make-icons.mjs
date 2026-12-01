// Generates tray icons and the app icon source PNG (no dependencies).
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};
function png(w, h, px) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    for (let x = 0; x < w * 4; x++) raw[y * (w * 4 + 1) + 1 + x] = px[y * w * 4 + x];
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0)),
  ]);
}
// shape: (x,y) => signed distance (<0 inside); color: (x,y) => [r,g,b]
function render(w, h, layers, ss = 4) {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) {
      const fx = x + (sx + 0.5) / ss, fy = y + (sy + 0.5) / ss;
      let cr = 0, cg = 0, cb = 0, ca = 0;
      for (const L of layers) {
        if (L.sdf(fx, fy) < 0) {
          const [lr, lg, lb] = L.color(fx, fy); const la = L.alpha ?? 1;
          cr = lr * la + cr * (1 - la); cg = lg * la + cg * (1 - la); cb = lb * la + cb * (1 - la);
          ca = la + ca * (1 - la);
        }
      }
      r += cr; g += cg; b += cb; a += ca;
    }
    const n = ss * ss, i = (y * w + x) * 4;
    const A = a / n;
    px[i] = A ? r / n / A : 0; px[i + 1] = A ? g / n / A : 0; px[i + 2] = A ? b / n / A : 0; px[i + 3] = A * 255;
  }
  return png(w, h, px);
}
const circle = (cx, cy, r) => (x, y) => Math.hypot(x - cx, y - cy) - r;
const ring = (cx, cy, r, t) => (x, y) => Math.abs(Math.hypot(x - cx, y - cy) - r) - t / 2;
const rect = (x0, y0, x1, y1) => (x, y) => Math.max(x0 - x, x - x1, y0 - y, y - y1);
const rrect = (x0, y0, x1, y1, rad) => (x, y) => {
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, hw = (x1 - x0) / 2 - rad, hh = (y1 - y0) / 2 - rad;
  const dx = Math.max(Math.abs(x - cx) - hw, 0), dy = Math.max(Math.abs(y - cy) - hh, 0);
  return Math.hypot(dx, dy) - rad;
};
const solid = (c) => () => c;

// Tray: 44x44 (22pt @2x). Three pipeline nodes joined by a line.
const S = 44;
const black = solid([0, 0, 0]);
const red = solid([255, 59, 48]);
function tray(color, hollowMiddle) {
  return [
    { sdf: rect(9, 20.5, 35, 23.5), color },
    { sdf: circle(8, 22, 5.5), color },
    hollowMiddle ? { sdf: ring(22, 22, 5, 2.6), color } : { sdf: circle(22, 22, 5.5), color },
    { sdf: circle(36, 22, 5.5), color },
  ];
}
const out = "src-tauri/icons/";
writeFileSync(out + "tray-ok.png", render(S, S, tray(black, false)));
writeFileSync(out + "tray-run.png", render(S, S, [...tray(black, true)].map((l, i) => i === 0 ? { ...l, sdf: (x, y) => Math.max(rect(9, 20.5, 35, 23.5)(x, y), -circle(22, 22, 6.5)(x, y)) } : l)));
writeFileSync(out + "tray-fail.png", render(S, S, tray(red, false)));

// App icon 1024
const W = 1024;
const bg = (x, y) => {
  const t = (x + y) / (2 * W);
  return [22 + 20 * t, 27 + 18 * t, 48 + 40 * t];
};
const green = solid([52, 199, 89]), amber = solid([255, 179, 64]), blue = solid([10, 132, 255]);
const white = solid([235, 240, 255]);
const icon = [
  { sdf: rrect(100, 100, 924, 924, 190), color: bg },
  { sdf: rect(250, 497, 774, 527), color: white, alpha: 0.85 },
  { sdf: circle(250, 512, 88), color: green },
  { sdf: circle(512, 512, 88), color: green },
  { sdf: circle(774, 512, 88), color: blue },
  { sdf: rect(250, 702, 512, 724), color: white, alpha: 0.35 },
  { sdf: circle(250, 713, 34), color: green, alpha: 0.6 },
  { sdf: circle(512, 713, 34), color: amber, alpha: 0.6 },
  { sdf: rect(250, 300, 774, 322), color: white, alpha: 0.35 },
  { sdf: circle(250, 311, 34), color: green, alpha: 0.6 },
  { sdf: circle(512, 311, 34), color: green, alpha: 0.6 },
  { sdf: circle(774, 311, 34), color: green, alpha: 0.6 },
];
writeFileSync("scripts/app-icon.png", render(W, W, icon, 2));
console.log("icons written");
