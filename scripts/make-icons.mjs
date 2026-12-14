// Generates the PWA icon set from one SVG. Run: node scripts/make-icons.mjs
import sharp from "sharp";
import { mkdirSync } from "node:fs";

const BG = "#050806";
const GREEN = "#4ade80";

/** `pad` shrinks the artwork towards the centre (maskable icons need a safe zone). */
function svg(size, pad) {
  const s = size;
  const k = 1 - pad * 2;
  const o = (s * pad);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="${BG}"/>
  <g transform="translate(${(o / s) * 512} ${(o / s) * 512}) scale(${k})">
    <path d="M256 56 408 108v128c0 98-62 174-152 216C166 410 104 334 104 236V108z" fill="#0b1a10" stroke="${GREEN}" stroke-width="18" stroke-linejoin="round"/>
    <circle cx="256" cy="240" r="84" fill="none" stroke="${GREEN}" stroke-width="10" opacity=".55"/>
    <circle cx="256" cy="240" r="44" fill="none" stroke="${GREEN}" stroke-width="10" opacity=".8"/>
    <path d="M256 240 L256 156 A84 84 0 0 1 330 198 Z" fill="${GREEN}" opacity=".35"/>
    <circle cx="256" cy="240" r="13" fill="${GREEN}"/>
    <path d="M256 150v-24M256 330v24M166 240h-24M346 240h24" stroke="${GREEN}" stroke-width="10" stroke-linecap="round"/>
  </g>
</svg>`;
}

const out = [
  ["public/icons/icon-192.png", 192, 0.04],
  ["public/icons/icon-512.png", 512, 0.04],
  ["public/icons/icon-maskable-512.png", 512, 0.17],
  ["src/app/icon.png", 512, 0.04],
  ["src/app/apple-icon.png", 180, 0.08],
];
mkdirSync("public/icons", { recursive: true });
for (const [file, size, pad] of out) {
  await sharp(Buffer.from(svg(size, pad))).resize(size, size).png().toFile(file);
  console.log("wrote", file);
}
