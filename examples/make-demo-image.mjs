// Renders docs/demo.png: a terminal-style card showing the before/after.
// Run after `npm run demo` + flatten so the numbers match the real output.
import { createCanvas } from "@napi-rs/canvas";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "docs");
mkdirSync(outDir, { recursive: true });

const COLORS = {
  bg: "#0d1117",
  panel: "#161b22",
  border: "#30363d",
  dim: "#8b949e",
  text: "#e6edf3",
  red: "#ff6b6b",
  green: "#3fb950",
  cyan: "#58a6ff",
  yellow: "#d29922",
};

const lines = [
  { text: "$ redact-verify check demo-leak.pdf", color: "dim" },
  { text: "" },
  { text: "FAIL  demo-leak.pdf", color: "red", bold: true },
  { text: "  2 pages · 2.0 KB · text layer: 343 chars", color: "dim" },
  { text: "" },
  { text: "  TEXT HIDDEN UNDER DARK BOXES (6)", color: "red" },
  { text: '  page 1  "Client: Jordan Testerson"', color: "text" },
  { text: '  page 1  "Account: 4111 1111 1111 1111"', color: "text" },
  { text: '  page 1  "Email: jordan.testerson@example.com"', color: "text" },
  { text: '  page 2  "IBAN: GB29 NWBK 6016 1331 9268 19"', color: "text" },
  { text: "" },
  { text: "  PERSONAL-DATA PATTERNS (5)", color: "red" },
  { text: '  page 1  card/account number  "4111 1111 1111 1111"', color: "cyan" },
  { text: '  page 2  IBAN                 "GB29 NWBK 6016 1331 9268 19"', color: "cyan" },
  { text: "" },
  { text: "  A black rectangle does not delete text.", color: "yellow" },
  { text: "" },
  { text: "$ redact-verify flatten demo-leak.pdf demo-safe.pdf", color: "dim" },
  { text: "$ redact-verify check demo-safe.pdf", color: "dim" },
  { text: "" },
  { text: "PASS  demo-safe.pdf", color: "green", bold: true },
  { text: "  2 pages · 50.1 KB · text layer: 0 chars", color: "dim" },
  { text: "" },
  { text: "  No text layer — the file is flat image data. Nothing to recover.", color: "green" },
];

const fontSize = 19;
const lineHeight = 28;
const padX = 34;
const padTop = 58;
const padBottom = 30;
const font = (bold) => `${bold ? "bold " : ""}${fontSize}px Consolas, "Courier New", monospace`;

const probe = createCanvas(10, 10).getContext("2d");
let maxWidth = 0;
for (const l of lines) {
  probe.font = font(l.bold);
  maxWidth = Math.max(maxWidth, probe.measureText(l.text).width);
}
const width = Math.ceil(maxWidth + padX * 2 + 40);
const height = Math.ceil(padTop + lines.length * lineHeight + padBottom);

const canvas = createCanvas(width, height);
const ctx = canvas.getContext("2d");
ctx.fillStyle = COLORS.bg;
ctx.fillRect(0, 0, width, height);

// rounded window chrome
const r = 14;
const x0 = 10;
const y0 = 10;
const w = width - 20;
const h = height - 20;
ctx.beginPath();
ctx.roundRect(x0, y0, w, h, r);
ctx.fillStyle = COLORS.panel;
ctx.fill();
ctx.strokeStyle = COLORS.border;
ctx.lineWidth = 1;
ctx.stroke();

// traffic lights + title
for (const [i, color] of ["#ff5f56", "#ffbd2e", "#27c93f"].entries()) {
  ctx.beginPath();
  ctx.arc(x0 + 24 + i * 20, y0 + 24, 6, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}
ctx.font = "14px Consolas, \"Courier New\", monospace";
ctx.fillStyle = COLORS.dim;
ctx.fillText("redact-verify — terminal", x0 + w / 2 - 90, y0 + 29);

let y = padTop + 12;
for (const l of lines) {
  if (l.text) {
    ctx.font = font(l.bold);
    ctx.fillStyle = COLORS[l.color || "text"];
    ctx.fillText(l.text, x0 + padX - 4, y);
  }
  y += lineHeight;
}

const out = join(outDir, "demo.png");
writeFileSync(out, canvas.toBuffer("image/png"));
console.log("wrote", out, `${width}x${height}`);
