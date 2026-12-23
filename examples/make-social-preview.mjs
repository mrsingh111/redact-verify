// Renders docs/social-preview.png (1280x630) for GitHub's repo social preview.
// Upload it in repo Settings -> Social preview.
import { loadImage, createCanvas } from "@napi-rs/canvas";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const W = 1280;
const H = 630;
const canvas = createCanvas(W, H);
const ctx = canvas.getContext("2d");

ctx.fillStyle = "#0d1117";
ctx.fillRect(0, 0, W, H);

// subtle top glow
const glow = ctx.createRadialGradient(W / 2, -80, 40, W / 2, -80, 700);
glow.addColorStop(0, "rgba(160, 30, 30, 0.35)");
glow.addColorStop(1, "rgba(13, 17, 23, 0)");
ctx.fillStyle = glow;
ctx.fillRect(0, 0, W, H);

const logo = await loadImage(readFileSync(join(root, "docs", "logo.png")));
const lw = 760;
const lh = (lw / logo.width) * logo.height;
ctx.drawImage(logo, (W - lw) / 2, 96, lw, lh);

ctx.textAlign = "center";
ctx.fillStyle = "#e6edf3";
ctx.font = "600 34px system-ui, 'Segoe UI', sans-serif";
ctx.fillText("Does your “redacted” PDF still give up", W / 2, 392);
ctx.fillText("the text under the black boxes?", W / 2, 436);

ctx.fillStyle = "#3fb950";
ctx.font = "22px system-ui, 'Segoe UI', sans-serif";
ctx.fillText("Free · open source · runs entirely in your browser — no upload", W / 2, 494);

ctx.fillStyle = "#58a6ff";
ctx.font = "22px ui-monospace, Consolas, monospace";
ctx.fillText("mrsingh111.github.io/redact-verify", W / 2, 544);

writeFileSync(join(root, "docs", "social-preview.png"), canvas.toBuffer("image/png"));
console.log("wrote docs/social-preview.png (1280x630)");
