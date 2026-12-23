// End-to-end test of the browser app in real Chrome (headless).
// Usage:
//   node test/web-e2e.mjs                      # serves local docs/ on a temp port
//   BASE_URL=https://mrsingh111.github.io/redact-verify/ node test/web-e2e.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { createCanvas } from "@napi-rs/canvas";
import { chromium } from "playwright-core";
import { openPdf } from "../src/pdf.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const docs = join(root, "docs");
const outDir = join(root, "out");
mkdirSync(outDir, { recursive: true });

const live = process.env.BASE_URL;
const stats = [];

function step(name) {
  console.log(`• ${name}`);
}

// --- tiny static file server for docs/ (local mode only) ---
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".pfb": "application/octet-stream",
  ".bcmap": "application/octet-stream",
};

function startServer() {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      const urlPath = decodeURIComponent(new URL(req.url, "http://x").pathname);
      let rel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
      const file = normalize(join(docs, rel));
      if (!file.startsWith(docs) || !existsSync(file)) {
        res.writeHead(404).end("not found");
        return;
      }
      const body = readFileSync(file);
      res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
      res.end(body);
    });
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}/` });
    });
  });
}

function browserPath() {
  const candidates = [
    process.env.CHROME_PATH,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ].filter(Boolean);
  const found = candidates.find((p) => existsSync(p));
  if (!found) throw new Error("No Chrome/Edge executable found. Set CHROME_PATH.");
  return found;
}

function cliCheck(file) {
  let out;
  let status = 0;
  try {
    out = execFileSync(
      process.execPath,
      [join(root, "bin", "redact-verify.mjs"), "check", file, "--json"],
      { encoding: "utf8" },
    );
  } catch (e) {
    out = e.stdout;
    status = e.status;
  }
  return { status, report: JSON.parse(out) };
}

async function waitBadge(page) {
  await page.waitForFunction(() => {
    const b = document.querySelector("#verdict .badge");
    return b && b.textContent.trim().length > 0;
  }, null, { timeout: 30000 });
  return (await page.textContent("#verdict .badge")).trim();
}

async function firstPagePixels(pdfPath, scale = 2) {
  const doc = await openPdf(readFileSync(pdfPath));
  const page = await doc.getPage(1);
  const viewport = page.getViewport({ scale });
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport }).promise;
  return { data: ctx.getImageData(0, 0, canvas.width, canvas.height).data, width: canvas.width, height: canvas.height, viewport };
}

function lumPx(img, x, y) {
  const i = (y * img.width + x) * 4;
  return 0.2126 * img.data[i] + 0.7152 * img.data[i + 1] + 0.0722 * img.data[i + 2];
}

async function settle(page) {
  await page
    .waitForFunction(
      () =>
        document
          .getAnimations()
          .filter((a) => {
            const t = a.effect?.getComputedTiming?.();
            return t && t.iterations !== Infinity;
          })
          .every((a) => a.playState === "finished"),
      null,
      { timeout: 5000 },
    )
    .catch(() => {});
}

async function upload(page, file) {
  // Reset the input so the change event fires even for the same file.
  await page.evaluate(() => {
    const input = document.getElementById("file");
    input.value = "";
    document.getElementById("verdict").replaceChildren();
    document.getElementById("report").replaceChildren();
    document.getElementById("error").hidden = true;
  });
  await page.setInputFiles("#file", file);
}

async function download(page, buttonSelector, target) {
  const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), page.click(buttonSelector)]);
  await dl.saveAs(target);
  return dl.suggestedFilename();
}

async function main() {
  let server;
  let base = live;
  if (!base) {
    const s = await startServer();
    server = s.server;
    base = s.url;
  }
  if (!base.endsWith("/")) base += "/";

  const browser = await chromium.launch({ executablePath: browserPath(), headless: true });
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const requests = [];
  const errors = [];
  page.on("request", (r) => requests.push(r.url()));
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push("console: " + m.text());
  });
  stats.push(["mode", live ? "live" : "local", base]);

  step(`open ${base}`);
  const res = await page.goto(base, { waitUntil: "networkidle" });
  assert.equal(res.status(), 200);
  assert.match(await page.title(), /redact-verify/);
  assert.match(await page.textContent(".privacy"), /never leaves|no upload/i);
  await settle(page);
  const logoOk = await page.evaluate(() => {
    const img = document.querySelector(".brand .logo");
    return !!img && img.complete && img.naturalWidth > 0;
  });
  assert.equal(logoOk, true, "header logo should load");
  await page.screenshot({ path: join(outDir, `web-start${live ? "-live" : ""}.png`), fullPage: true });
  stats.push(["index.html", "ok", `${requests.length} requests`]);

  // --- cursors: PDF document cursor, pointer variant, redaction-box variant ---
  step("custom PDF cursors are applied (body, buttons, preview overlay)");
  const bodyCursor = await page.evaluate(() => getComputedStyle(document.body).cursor);
  assert.match(bodyCursor, /cursor-doc\.png/);
  const btnCursor = await page.evaluate(() => getComputedStyle(document.getElementById("btn-sample")).cursor);
  assert.match(btnCursor, /cursor-pointer\.png/);
  stats.push(["cursors", "applied", "body=cursor-doc.png, button=cursor-pointer.png"]);

  // --- hero demo: manual toggle reveals / re-hides the text under the bars ---
  step("hero demo: toggle slides the black bars away, toggle again puts them back");
  assert.equal(await page.getAttribute(".hero-demo", "data-revealed"), "false");
  await page.click("#hero-toggle");
  assert.equal(await page.getAttribute("#hero-toggle", "aria-pressed"), "true");
  assert.equal(await page.getAttribute(".hero-demo", "data-revealed"), "true");
  assert.match(await page.textContent("#demo-caption"), /still in the file/);
  await page.waitForTimeout(650);
  const barScaleRevealed = await page.evaluate(() => {
    const m = new DOMMatrix(getComputedStyle(document.querySelector(".demo-bar")).transform);
    return Math.abs(m.a);
  });
  assert.ok(barScaleRevealed < 0.05, `black bar should slide away when revealed (scaleX ${barScaleRevealed})`);
  await page.screenshot({ path: join(outDir, `web-hero${live ? "-live" : ""}.png`), fullPage: false });
  await page.click("#hero-toggle");
  assert.equal(await page.getAttribute("#hero-toggle", "aria-pressed"), "false");
  assert.match(await page.textContent("#demo-caption"), /Looks redacted/);
  await page.waitForTimeout(650);
  const barScaleHidden = await page.evaluate(() => {
    const m = new DOMMatrix(getComputedStyle(document.querySelector(".demo-bar")).transform);
    return Math.abs(m.a);
  });
  assert.ok(barScaleHidden > 0.95, `black bar should cover the text again (scaleX ${barScaleHidden})`);
  stats.push(["hero demo", "toggle ok", `revealed scaleX ${barScaleRevealed.toFixed(3)} -> hidden ${barScaleHidden.toFixed(3)}`]);

  // --- info cards are visible right away (no scroll-reveal hiding) ---
  step("info cards are visible on load (calmer page, no scroll gating)");
  const cardOpacities = await page.evaluate(() =>
    [...document.querySelectorAll(".notes .card")].map((c) => Number(getComputedStyle(c).opacity)),
  );
  assert.equal(cardOpacities.length, 3);
  assert.ok(cardOpacities.every((o) => o > 0.99), `all cards visible (${cardOpacities.join(",")})`);
  stats.push(["info cards", "visible on load", `opacity ${cardOpacities.join("/")}`]);

  // --- 0. sample button: loads the bundled specimen and shows FAIL ---
  step("click 'Try a sample PDF', expect FAIL on the bundled specimen");
  await page.click("#btn-sample");
  assert.equal(await waitBadge(page), "FAIL");
  assert.match(await page.textContent("#fileName"), /sample-leaky\.pdf/);
  assert.match(await page.textContent("#report"), /TEXT HIDDEN UNDER DARK BOXES \(4\)/);
  stats.push(["sample button", "FAIL as expected", "bundled sample-leaky.pdf loaded"]);

  // --- 1. leaky.pdf: check must FAIL and list hidden text ---
  step("upload leaky.pdf, expect FAIL with the hidden lines");
  await upload(page, join(root, "fixtures", "leaky.pdf"));
  const v1 = await waitBadge(page);
  assert.equal(v1, "FAIL");
  const report1 = await page.textContent("#report");
  assert.match(report1, /TEXT HIDDEN UNDER DARK BOXES \(4\)/);
  assert.match(report1, /Client: Aisha Khan/);
  assert.match(report1, /Account: 4417 8802 9931 5521/);
  assert.match(report1, /PERSONAL-DATA PATTERNS \(3\)/);
  assert.match(report1, /METADATA \(3\)/);
  assert.equal(await page.isVisible("#preview"), true);
  const previewInk = await page.evaluate(() => {
    const c = document.getElementById("preview");
    const { data } = c.getContext("2d").getImageData(0, 0, c.width, c.height);
    let dark = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] < 60) dark++;
    return { w: c.width, h: c.height, dark };
  });
  assert.ok(previewInk.w > 200 && previewInk.dark > 2000, `preview should show the page (${JSON.stringify(previewInk)})`);
  await settle(page);
  await page.screenshot({ path: join(outDir, `web-fail${live ? "-live" : ""}.png`), fullPage: true });
  const layout = await page.evaluate(() => {
    const rows = [...document.querySelectorAll("#report .line")];
    return {
      rows: rows.length,
      minOpacity: Math.min(...rows.map((r) => Number(getComputedStyle(r).opacity))),
      overflowX: document.documentElement.scrollWidth - window.innerWidth,
      previewVisible: document.getElementById("preview").getBoundingClientRect().width > 100,
    };
  });
  assert.equal(layout.rows, 10, "4 hidden + 3 pattern + 3 metadata rows");
  assert.ok(layout.minOpacity > 0.99, `all rows should be fully visible after the stagger (min ${layout.minOpacity})`);
  assert.ok(layout.overflowX <= 0, `no horizontal overflow (${layout.overflowX}px)`);
  assert.equal(layout.previewVisible, true);
  stats.push(["layout", "10/10 rows visible", `${layout.rows} rows, opacity ${layout.minOpacity}, overflowX ${layout.overflowX}px`]);
  stats.push(["check leaky", "FAIL as expected", `${previewInk.w}x${previewInk.h} preview`]);

  // --- 2. flatten download -> CLI check must PASS ---
  step("flatten & download, then verify the download with the CLI");
  const safePath = join(outDir, `e2e-safe${live ? "-live" : ""}.pdf`);
  const safeName = await download(page, "#btn-flatten", safePath);
  assert.equal(safeName, "leaky-safe.pdf");
  const safe = cliCheck(safePath);
  assert.equal(safe.report.verdict, "PASS");
  assert.equal(safe.report.totals.chars, 0);
  assert.equal(safe.report.pageCount, 1);
  const passBadge = await waitBadge(page);
  assert.equal(passBadge, "PASS");
  stats.push(["flatten", safeName, `${safePath} → CLI PASS, 0 chars`]);

  // --- 3. banner.pdf: white text over a dark header is visible, must PASS ---
  step("upload banner.pdf (white text on a dark header), expect PASS");
  await upload(page, join(root, "fixtures", "banner.pdf"));
  assert.equal(await waitBadge(page), "PASS");
  assert.doesNotMatch(await page.textContent("#report"), /TEXT HIDDEN UNDER DARK BOXES/);
  stats.push(["banner.pdf", "PASS as expected", "white-on-dark not flagged hidden"]);

  // --- 4. exposed.pdf: WARN (visible PII), redact --auto -> PASS + 3 lines listed ---
  step("upload exposed.pdf, redact PII lines & download, expect PASS and 3 blacked-out lines");
  await upload(page, join(root, "fixtures", "exposed.pdf"));
  assert.equal(await waitBadge(page), "WARN");
  assert.match(await page.textContent("#report"), /PERSONAL-DATA PATTERNS \(3\)/);
  const redPath = join(outDir, `e2e-redacted${live ? "-live" : ""}.pdf`);
  const redName = await download(page, "#btn-redact", redPath);
  assert.equal(redName, "exposed-redacted.pdf");
  const red = cliCheck(redPath);
  assert.equal(red.report.verdict, "PASS");
  assert.equal(red.report.totals.chars, 0);
  await page.waitForFunction(
    () => /Blacked out|Saved exposed-redacted\.pdf/.test(document.getElementById("status").textContent) ||
      /Saved exposed-redacted\.pdf/.test(document.getElementById("status").textContent),
    null,
    { timeout: 30000 },
  );
  const status = await page.textContent("#status");
  assert.match(status, /Saved exposed-redacted\.pdf/);
  assert.match(status, /3 pattern line\(s\) blacked out/);
  assert.match(status, /4417 8802 9931 5521/);
  assert.match(status, /Names are not auto-detected/);
  assert.doesNotMatch(status, /Client: Aisha Khan/);
  // re-check inside the page should show PASS
  await page.waitForFunction(
    () => document.querySelector("#verdict .badge")?.textContent.trim() === "PASS",
    null,
    { timeout: 30000 },
  );
  stats.push(["redact PII", redName, "CLI PASS, 3 lines blacked out, page re-check PASS"]);

  // --- 5. form fields fixture: values outside the page text layer are listed ---
  step("upload fields.pdf, expect WARN listing form field values with their patterns");
  await upload(page, join(root, "fixtures", "fields.pdf"));
  assert.equal(await waitBadge(page), "WARN");
  const fieldsReport = await page.textContent("#report");
  assert.match(fieldsReport, /FORM FIELDS & ANNOTATIONS \(2\)/);
  assert.match(fieldsReport, /contact_email/);
  assert.match(fieldsReport, /aisha\.khan@example\.com/);
  assert.match(fieldsReport, /contact_phone/);
  assert.equal(await page.locator("#report .pill").count(), 2);
  stats.push(["form fields", "WARN", "2 AcroForm values listed with pattern pills"]);

  // --- 6. manual redaction box: drag on preview, undo, redraw, flatten, verify pixels ---
  step("draw a manual box on the preview, undo it, draw again, flatten and check the pixels");
  await upload(page, join(root, "fixtures", "exposed.pdf"));
  assert.equal(await waitBadge(page), "WARN");
  await settle(page);
  const drawBox = async () => {
    await page.locator("#overlay").scrollIntoViewIfNeeded();
    const ob = await page.locator("#overlay").boundingBox();
    const from = { x: ob.x + ob.width * 0.08, y: ob.y + ob.height * 0.055 };
    const to = { x: ob.x + ob.width * 0.55, y: ob.y + ob.height * 0.12 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
  };
  await drawBox();
  assert.match(await page.textContent("#box-hint"), /1 manual box on this page/);
  assert.equal(await page.isEnabled("#btn-box-undo"), true);
  await page.click("#btn-box-undo");
  assert.match(await page.textContent("#box-hint"), /Drag on the page to add a black box/);
  assert.equal(await page.isDisabled("#btn-box-undo"), true);
  await drawBox();
  assert.match(await page.textContent("#box-hint"), /1 manual box on this page/);
  const manualPath = join(outDir, `e2e-manual${live ? "-live" : ""}.pdf`);
  const manualName = await download(page, "#btn-flatten", manualPath);
  assert.equal(manualName, "exposed-safe.pdf");
  const manualCheck = cliCheck(manualPath);
  assert.equal(manualCheck.report.verdict, "PASS");
  assert.equal(manualCheck.report.totals.chars, 0);
  await page.waitForFunction(
    () => /1 manual box blacked out/.test(document.getElementById("status").textContent),
    null,
    { timeout: 30000 },
  );
  // The dragged region (PDF points: x 47.6-327.25, y 740.96-795.69) must now be black.
  const img = await firstPagePixels(manualPath, 2);
  const [ax, ay] = img.viewport.convertToViewportPoint(47.6, 740.96);
  const [bx, by] = img.viewport.convertToViewportPoint(327.25, 795.69);
  const bx0 = Math.round(Math.min(ax, bx) + 8);
  const bx1 = Math.round(Math.max(ax, bx) - 8);
  const by0 = Math.round(Math.min(ay, by) + 8);
  const by1 = Math.round(Math.max(ay, by) - 8);
  let dark = 0;
  let total = 0;
  for (let y = by0; y < by1; y++) {
    for (let x = bx0; x < bx1; x++) {
      total++;
      if (lumPx(img, x, y) < 40) dark++;
    }
  }
  assert.ok(total > 200, "sampled box area should have pixels");
  assert.ok(dark / total > 0.97, `manual box region should be black (${dark}/${total})`);
  stats.push(["manual box", manualName, `CLI PASS, ${(100 * dark / total).toFixed(1)}% black in dragged region`]);

  // --- 7. invalid file -> visible error, no crash ---
  step("upload a non-PDF, expect a readable error");
  const badPath = join(outDir, "not-a.pdf");
  writeFileSync(badPath, "this is not a pdf");
  await upload(page, badPath);
  await page.waitForSelector("#error:not([hidden])", { timeout: 30000 });
  assert.match(await page.textContent("#error"), /Could not read this PDF/);
  stats.push(["bad file", "error shown", (await page.textContent("#error")).slice(0, 60)]);

  // --- 5. nothing left the browser ---
  const origin = new URL(base).origin;
  const external = requests.filter((u) => !u.startsWith(origin) && !u.startsWith("data:") && !u.startsWith("blob:"));
  assert.deepEqual(external, [], `unexpected external requests: ${external.join(", ")}`);
  stats.push(["network", "local only", `${requests.length} requests, 0 external`]);

  const appErrors = errors.filter((e) => !/Could not read this PDF/.test(e) && !/InvalidPDF|InvalidPDFException/.test(e));
  stats.push(["console errors", appErrors.length ? appErrors.join(" | ") : "none", ""]);

  // --- 6. prefers-reduced-motion: opacity-only variants ---
  step("prefers-reduced-motion: motion is replaced by gentle fades");
  const rmCtx = await browser.newContext({ reducedMotion: "reduce", viewport: { width: 1280, height: 900 } });
  const rmPage = await rmCtx.newPage();
  await rmPage.goto(base, { waitUntil: "networkidle" });
  const revealAnim = await rmPage.evaluate(() => getComputedStyle(document.querySelector(".reveal")).animationName);
  assert.match(revealAnim, /fade-only/);
  const rmFlags = await rmPage.evaluate(() => ({
    cardOpacity: getComputedStyle(document.querySelector(".notes .card")).opacity,
    logoAnim: getComputedStyle(document.querySelector(".brand .logo")).animationName,
    demoAuto: document.querySelector(".hero-demo").dataset.revealed,
  }));
  assert.equal(rmFlags.cardOpacity, "1");
  assert.equal(rmFlags.logoAnim, "none");
  assert.equal(rmFlags.demoAuto, "false");
  await rmPage.click("#btn-sample");
  await waitBadge(rmPage);
  const rowAnim = await rmPage.evaluate(() => getComputedStyle(document.querySelector(".line")).animationName);
  assert.match(rowAnim, /fade-only/);
  await rmCtx.close();
  stats.push(["reduced motion", "fade-only", `reveal=${revealAnim} row=${rowAnim}`]);

  // --- 7. mobile layout: no horizontal overflow at 390px ---
  step("mobile viewport (390x844): no horizontal overflow");
  const mCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const mPage = await mCtx.newPage();
  await mPage.goto(base, { waitUntil: "networkidle" });
  await mPage.click("#btn-sample");
  await waitBadge(mPage);
  await settle(mPage);
  const mOverflow = await mPage.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(mOverflow <= 0, `mobile horizontal overflow: ${mOverflow}px`);
  await mPage.screenshot({ path: join(outDir, `web-mobile${live ? "-live" : ""}.png`), fullPage: true });
  await mCtx.close();
  stats.push(["mobile 390px", "no overflow", `overflowX ${mOverflow}px`]);

  await browser.close();
  if (server) server.close();

  console.log("\nweb E2E results:");
  for (const row of stats) console.log("  " + row.filter(Boolean).join("  ·  "));
  if (appErrors.length) {
    console.error("console errors:", appErrors);
    process.exitCode = 1;
  }
  console.log("web E2E: PASS");
}

main().catch((err) => {
  console.error("web E2E: FAIL");
  console.error(err);
  process.exit(1);
});
