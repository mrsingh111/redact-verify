// Renders the SVG logo sources in docs/ into PNG sizes for favicons / avatars.
// Usage: node scripts/make-logos.mjs
import { loadImage, createCanvas } from "@napi-rs/canvas";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const docs = join(here, "..", "docs");

async function renderSvg(file, width, height, out) {
  const img = await loadImage(readFileSync(join(docs, file)));
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, 0, 0, width, height);
  writeFileSync(join(docs, out), canvas.toBuffer("image/png"));
  console.log(`wrote docs/${out} (${width}x${height})`);
}

for (const size of [512, 256, 64]) {
  await renderSvg("icon.svg", size, size, `icon-${size}.png`);
}
// 32px and 16px favicons use the simplified, chunkier mark
for (const size of [32, 16]) {
  await renderSvg("icon-small.svg", size, size, `icon-${size}.png`);
}
await renderSvg("logo.svg", 840, 192, "logo.png");
