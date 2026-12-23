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

ctx.fillStyle = "#081210";
ctx.fillRect(0, 0, W, H);

// subtle top glow: emerald from the magnifier, a touch of rose from the text lines
const glow = ctx.createRadialGradient(W * 0.3, -80, 40, W * 0.3, -80, 700);
glow.addColorStop(0, "rgba(52, 211, 153, 0.22)");
glow.addColorStop(1, "rgba(8, 18, 16, 0)");
ctx.fillStyle = glow;
ctx.fillRect(0, 0, W, H);
const glow2 = ctx.createRadialGradient(W * 0.78, -60, 40, W * 0.78, -60, 560);
glow2.addColorStop(0, "rgba(244, 63, 94, 0.16)");
glow2.addColorStop(1, "rgba(8, 18, 16, 0)");
ctx.fillStyle = glow2;
ctx.fillRect(0, 0, W, H);

const logo = await loadImage(readFileSync(join(root, "docs", "logo.png")));
const lw = 760;
const lh = (lw / logo.width) * logo.height;
ctx.drawImage(logo, (W - lw) / 2, 96, lw, lh);

ctx.textAlign = "center";
ctx.fillStyle = "#f2fbf7";
ctx.font = "600 34px system-ui, 'Segoe UI', sans-serif";
ctx.fillText("Does your “redacted” PDF still give up", W / 2, 392);
ctx.fillText("the text under the black boxes?", W / 2, 436);

ctx.fillStyle = "#34d399";
ctx.font = "22px system-ui, 'Segoe UI', sans-serif";
ctx.fillText("Free · open source · runs entirely in your browser — no upload", W / 2, 494);

ctx.fillStyle = "#6ee7b7";
ctx.font = "22px ui-monospace, Consolas, monospace";
ctx.fillText("mrsingh111.github.io/redact-verify", W / 2, 544);

writeFileSync(join(root, "docs", "social-preview.png"), canvas.toBuffer("image/png"));
console.log("wrote docs/social-preview.png (1280x630)");
