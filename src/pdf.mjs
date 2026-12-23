// PDF reading helpers: text items (with positions) and dark filled boxes.
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const STANDARD_FONTS = join(here, "..", "node_modules", "pdfjs-dist", "standard_fonts") + "/";

export async function openPdf(bytes) {
  return getDocument({
    data: new Uint8Array(bytes),
    standardFontDataUrl: STANDARD_FONTS,
    isEvalSupported: false,
    useSystemFonts: true,
  }).promise;
}

// --- text ---------------------------------------------------------------

export async function extractItems(page) {
  const { items } = await page.getTextContent();
  const out = [];
  for (const it of items) {
    if (typeof it.str !== "string") continue;
    const [a, b, c, d, e, f] = it.transform;
    const size = Math.hypot(b, d) || Math.abs(d) || 10;
    const width = it.width ?? 0;
    out.push({
      str: it.str,
      x: e,
      y: f,
      width,
      size,
      hasEOL: !!it.hasEOL,
      box: {
        x0: e,
        y0: f - size * 0.2,
        x1: e + Math.max(width, 0.1),
        y1: f + size * 0.85,
      },
    });
  }
  return out;
}

export function textOf(items) {
  let out = "";
  for (const it of items) {
    out += it.str;
    if (it.hasEOL) out += "\n";
  }
  return out;
}

// Groups text fragments into visual lines (same baseline, left to right).
export function linesOf(items) {
  const sorted = [...items].sort((p, q) => q.y - p.y || p.x - q.x);
  const lines = [];
  for (const it of sorted) {
    if (!it.str) continue;
    const tol = Math.max(2, it.size * 0.4);
    let line = lines.find((l) => Math.abs(l.y - it.y) <= tol);
    if (!line) {
      line = { y: it.y, items: [] };
      lines.push(line);
    }
    line.items.push(it);
  }
  for (const l of lines) {
    l.items.sort((p, q) => p.x - q.x);
    l.text = l.items.map((i) => i.str).join("");
    l.box = {
      x0: Math.min(...l.items.map((i) => i.box.x0)),
      y0: Math.min(...l.items.map((i) => i.box.y0)),
      x1: Math.max(...l.items.map((i) => i.box.x1)),
      y1: Math.max(...l.items.map((i) => i.box.y1)),
    };
  }
  return lines.sort((p, q) => q.y - p.y);
}

// --- dark filled boxes --------------------------------------------------

// 2D affine matrix [a, b, c, d, e, f] (PDF convention: x' = a*x + c*y + e)
function mul(m, n) {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

function apply(m, x, y) {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function bounds(m, x0, y0, x1, y1) {
  const pts = [
    apply(m, x0, y0),
    apply(m, x1, y0),
    apply(m, x0, y1),
    apply(m, x1, y1),
  ];
  return {
    x0: Math.min(...pts.map((p) => p[0])),
    y0: Math.min(...pts.map((p) => p[1])),
    x1: Math.max(...pts.map((p) => p[0])),
    y1: Math.max(...pts.map((p) => p[1])),
  };
}

function hexLuminance(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  if (!m) return 1;
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const FILL_PAINT = new Set([
  OPS.fill,
  OPS.eoFill,
  OPS.fillStroke,
  OPS.eoFillStroke,
  OPS.closeFillStroke,
  OPS.closeEOFillStroke,
].filter((v) => typeof v === "number"));

const DARK = 0.35;
const MIN_AREA = 6; // pt^2 - ignore hairline rules and specks

export async function extractDarkBoxes(page) {
  const { fnArray, argsArray } = await page.getOperatorList();
  const names = Object.fromEntries(Object.entries(OPS).map(([k, v]) => [v, k]));
  const boxes = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  const stack = [];
  let lum = 0; // current fill luminance (0 = black, 1 = white)
  let lumStack = [];
  let pending = null; // bbox from rectangle ops waiting for a fill

  const pushBox = (b) => {
    if ((b.x1 - b.x0) * (b.y1 - b.y0) >= MIN_AREA) boxes.push(b);
  };

  for (let i = 0; i < fnArray.length; i++) {
    const name = names[fnArray[i]];
    const a = argsArray[i];
    if (name === "save") {
      stack.push(ctm);
      lumStack.push(lum);
    } else if (name === "restore") {
      if (stack.length) ctm = stack.pop();
      if (lumStack.length) lum = lumStack.pop();
    } else if (name === "transform") {
      ctm = mul(ctm, a);
    } else if (name === "setFillRGBColor" || name === "setFillColor") {
      lum = typeof a[0] === "string" ? hexLuminance(a[0]) : 1;
    } else if (name === "setFillGray") {
      lum = Number(a[0] ?? 1);
    } else if (name === "setFillCMYKColor") {
      const [c, m, y, k] = a.map((v) => Number(v) || 0);
      const r = 1 - Math.min(1, c + k);
      const g = 1 - Math.min(1, m + k);
      const b = 1 - Math.min(1, y + k);
      lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    } else if (name === "rectangle") {
      const [x, y, w, h] = a;
      const bb = bounds(ctm, x, y, x + w, y + h);
      pending = pending ? union(pending, bb) : bb;
    } else if (name === "constructPath") {
      // args: [paintOps, pathData, minMax]
      const paintOps = Array.isArray(a[0]) ? a[0] : [a[0]];
      const minMax = a[2];
      const fills = paintOps.some((op) => FILL_PAINT.has(op));
      if (!fills || lum > DARK || !minMax) continue;
      const [x0, y0, x1, y1] = [
        Number(minMax[0]),
        Number(minMax[1]),
        Number(minMax[2]),
        Number(minMax[3]),
      ];
      pushBox(bounds(ctm, Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)));
    } else if (name === "fill" || name === "eoFill" || name === "fillStroke" || name === "eoFillStroke") {
      if (pending && lum <= DARK) pushBox(pending);
      pending = null;
    } else if (name === "endPath") {
      pending = null;
    }
  }
  return boxes;
}

function union(p, q) {
  return {
    x0: Math.min(p.x0, q.x0),
    y0: Math.min(p.y0, q.y0),
    x1: Math.max(p.x1, q.x1),
    y1: Math.max(p.y1, q.y1),
  };
}

// Fraction of `p` covered by `q`.
function coverage(p, q) {
  const x0 = Math.max(p.x0, q.x0);
  const y0 = Math.max(p.y0, q.y0);
  const x1 = Math.min(p.x1, q.x1);
  const y1 = Math.min(p.y1, q.y1);
  if (x1 <= x0 || y1 <= y0) return 0;
  const area = Math.max(1e-6, (p.x1 - p.x0) * (p.y1 - p.y0));
  return ((x1 - x0) * (y1 - y0)) / area;
}

export function findHiddenText(items, darkBoxes) {
  const hits = [];
  for (const it of items) {
    if (!it.str.trim()) continue;
    const worst = Math.max(0, ...darkBoxes.map((b) => coverage(it.box, b)));
    if (worst >= 0.5) hits.push({ str: it.str, box: it.box, coverage: worst });
  }
  return hits;
}
