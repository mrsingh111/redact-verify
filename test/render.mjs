// Dev helper: render page 1 of a PDF to a PNG for eyeballing.
// Usage: node test/render.mjs <in.pdf> <out.png> [scale]
import { readFileSync, writeFileSync } from "node:fs";
import { createCanvas } from "@napi-rs/canvas";
import { openPdf } from "../src/pdf.mjs";

const [input, output, scaleArg] = process.argv.slice(2);
if (!input || !output) {
  console.error("usage: node test/render.mjs <in.pdf> <out.png> [scale]");
  process.exit(2);
}
const scale = Number(scaleArg) || 1.5;
const doc = await openPdf(readFileSync(input));
const page = await doc.getPage(1);
const viewport = page.getViewport({ scale });
const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
const ctx = canvas.getContext("2d");
ctx.fillStyle = "#fff";
ctx.fillRect(0, 0, canvas.width, canvas.height);
await page.render({ canvas, canvasContext: ctx, viewport }).promise;
writeFileSync(output, canvas.toBuffer("image/png"));
console.log("wrote", output, canvas.width + "x" + canvas.height);
