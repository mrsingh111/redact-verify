// The fix: rasterize every page, so nothing survives except the pixels.
// Optional --auto blackens lines that contain personal-data patterns.
import { createCanvas } from "@napi-rs/canvas";
import { PDFDocument } from "pdf-lib";
import { extractItems, linesOf, openPdf } from "./pdf.mjs";
import { scanText } from "./pii.mjs";

const PAD_PT = 3;

function pad(b) {
  return { x0: b.x0 - PAD_PT, y0: b.y0 - PAD_PT, x1: b.x1 + PAD_PT, y1: b.y1 + PAD_PT };
}

export async function rasterizePdf(bytes, { scale = 2, boxes = [], auto = false } = {}) {
  const doc = await openPdf(bytes);
  const out = await PDFDocument.create();
  out.setCreator("redact-verify");
  out.setProducer("redact-verify");
  const redacted = [];

  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const viewport = page.getViewport({ scale });
    const base = page.getViewport({ scale: 1 });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext: ctx, viewport }).promise;

    const pageBoxes = [...boxes];
    if (auto) {
      const lines = linesOf(await extractItems(page));
      for (const line of lines) {
        if (scanText(line.text).length) {
          pageBoxes.push(pad(line.box));
          redacted.push({ page: n, text: line.text.trim() });
        }
      }
    }

    if (pageBoxes.length) {
      ctx.fillStyle = "#000000";
      for (const b of pageBoxes) {
        const [ax, ay] = viewport.convertToViewportPoint(b.x0, b.y0);
        const [bx, by] = viewport.convertToViewportPoint(b.x1, b.y1);
        const x0 = Math.min(ax, bx);
        const y0 = Math.min(ay, by);
        ctx.fillRect(x0 - 1, y0 - 1, Math.abs(bx - ax) + 2, Math.abs(by - ay) + 2);
      }
    }

    const png = canvas.toBuffer("image/png");
    const img = await out.embedPng(png);
    const newPage = out.addPage([base.width, base.height]);
    newPage.drawImage(img, { x: 0, y: 0, width: base.width, height: base.height });
    page.cleanup();
  }

  const saved = await out.save();
  return { bytes: Buffer.from(saved), redacted };
}

export function parseBoxList(values) {
  // "x,y,w,h" in PDF points, origin bottom-left
  return values.map((v) => {
    const parts = String(v).split(",").map(Number);
    if (parts.length !== 4 || parts.some((x) => !Number.isFinite(x))) {
      throw new Error(`Bad --box "${v}". Expected x,y,w,h in PDF points.`);
    }
    const [x, y, w, h] = parts;
    return { x0: x, y0: y, x1: x + w, y1: y + h };
  });
}
