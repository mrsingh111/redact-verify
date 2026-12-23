// Renders the custom 32x32 PDF-style mouse cursors into docs/.
// Usage: node scripts/make-cursors.mjs
// Hotspots: cursor-doc / cursor-pointer at (3, 2), cursor-box at (16, 16).
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const docs = join(dirname(fileURLToPath(import.meta.url)), "..", "docs");

const DOC = `
<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
  <path d="M4 2h14l7 7v19.5a1.5 1.5 0 0 1-1.5 1.5h-18A1.5 1.5 0 0 1 4 28.5z" fill="#f7fffb" stroke="#0b0f17" stroke-width="1.7" stroke-linejoin="round"/>
  <path d="M18 2v7h7" fill="none" stroke="#0b0f17" stroke-width="1.7" stroke-linejoin="round"/>
  <rect x="8" y="12" width="12" height="2.6" rx="1.3" fill="#fb7185"/>
  <rect x="7" y="17" width="16" height="4" rx="1.4" fill="#030b08"/>
  <rect x="8" y="24" width="9" height="2.6" rx="1.3" fill="#e11d48"/>
</svg>`;

const POINTER = `
<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
  <path d="M3 2h12l6 6v16.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 24.5z" fill="#f7fffb" stroke="#0b0f17" stroke-width="1.7" stroke-linejoin="round"/>
  <path d="M15 2v6h6" fill="none" stroke="#0b0f17" stroke-width="1.7" stroke-linejoin="round"/>
  <rect x="7" y="11" width="9" height="2.4" rx="1.2" fill="#fb7185"/>
  <rect x="6" y="15.5" width="13" height="3.8" rx="1.3" fill="#030b08"/>
  <line x1="26.5" y1="27" x2="31" y2="31.5" stroke="#0b0f17" stroke-width="5" stroke-linecap="round"/>
  <line x1="26.5" y1="27" x2="31" y2="31.5" stroke="#34d399" stroke-width="2.6" stroke-linecap="round"/>
  <circle cx="22" cy="22" r="7.2" fill="#061512" stroke="#0b0f17" stroke-width="5"/>
  <circle cx="22" cy="22" r="7.2" fill="#061512" stroke="#34d399" stroke-width="2.6"/>
  <rect x="18.6" y="19.6" width="7" height="2.2" rx="1.1" fill="#6ee7b7"/>
  <rect x="18.6" y="23.1" width="4.6" height="2.2" rx="1.1" fill="#34d399"/>
</svg>`;

const BOX = `
<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
  <g stroke-linecap="round">
    <line x1="16" y1="2" x2="16" y2="10" stroke="#0b0f17" stroke-width="5"/>
    <line x1="16" y1="22" x2="16" y2="30" stroke="#0b0f17" stroke-width="5"/>
    <line x1="2" y1="16" x2="10" y2="16" stroke="#0b0f17" stroke-width="5"/>
    <line x1="22" y1="16" x2="30" y2="16" stroke="#0b0f17" stroke-width="5"/>
    <line x1="16" y1="2" x2="16" y2="10" stroke="#f7fffb" stroke-width="2.2"/>
    <line x1="16" y1="22" x2="16" y2="30" stroke="#f7fffb" stroke-width="2.2"/>
    <line x1="2" y1="16" x2="10" y2="16" stroke="#f7fffb" stroke-width="2.2"/>
    <line x1="22" y1="16" x2="30" y2="16" stroke="#f7fffb" stroke-width="2.2"/>
  </g>
  <rect x="10" y="12.6" width="12" height="6.8" rx="1.8" fill="#030b08" stroke="#fb7185" stroke-width="1.3"/>
</svg>`;

async function render(svg, out) {
  const img = await loadImage(Buffer.from(svg));
  const canvas = createCanvas(32, 32);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, 0, 0, 32, 32);
  const buf = canvas.toBuffer("image/png");
  writeFileSync(join(docs, out), buf);
  console.log(`wrote docs/${out} (${buf.length} bytes)`);
}

await render(DOC, "cursor-doc.png");
await render(POINTER, "cursor-pointer.png");
await render(BOX, "cursor-box.png");
