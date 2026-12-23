// Automated tests for redact-verify.
// Run: npm test
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createCanvas } from "@napi-rs/canvas";
import { scanText } from "../src/pii.mjs";
import { extractItems, openPdf } from "../src/pdf.mjs";
import { verifyPdf } from "../src/verify.mjs";
import { rasterizePdf } from "../src/flatten.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const fixture = (name) => readFileSync(join(root, "fixtures", name));
const cli = (args) =>
  execFileSync(process.execPath, [join(root, "bin", "redact-verify.mjs"), ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

async function renderRgba(pdfBytes, scale = 1) {
  const doc = await openPdf(pdfBytes);
  const page = await doc.getPage(1);
  const vp = page.getViewport({ scale });
  const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
  return { page, viewport: vp, data: ctx.getImageData(0, 0, canvas.width, canvas.height).data, width: canvas.width, height: canvas.height };
}

function luminanceAt(img, x, y) {
  const i = (y * img.width + x) * 4;
  return 0.2126 * img.data[i] + 0.7152 * img.data[i + 1] + 0.0722 * img.data[i + 2];
}

test("scanText finds PII patterns and ignores ordinary numbers", () => {
  const found = scanText(
    "Email: aisha.khan@example.com Phone: +44 7700 900123 Account: 4417 8802 9931 5521 " +
      "IBAN DE89 3704 0044 0532 0130 00 SSN 123-45-6789 Balance: 12,480.00 Date: 2026-12-23",
  );
  const kinds = found.map((f) => f.type).sort();
  assert.deepEqual(kinds, ["IBAN", "SSN", "card/account number", "email", "phone/ID number"]);
  assert.equal(found.filter((f) => f.value.includes("12,480")).length, 0);
});

test("check: leaky.pdf fails, names the hidden text and the PII", async () => {
  const r = await verifyPdf(fixture("leaky.pdf"), { fileName: "leaky.pdf" });
  assert.equal(r.verdict, "FAIL");
  const hidden = r.pages.flatMap((p) => p.hidden.map((h) => h.str));
  for (const s of ["Client: Aisha Khan", "Account: 4417 8802 9931 5521", "Email: aisha.khan@example.com"]) {
    assert.ok(hidden.includes(s), `expected hidden: ${s}`);
  }
  const piiTypes = r.pages.flatMap((p) => p.pii.map((x) => x.type));
  assert.ok(piiTypes.includes("email"));
  assert.ok(piiTypes.includes("card/account number"));
  assert.ok(r.metadata.personal.some((m) => m.key === "Author" && m.value === "Aisha Khan"));
});

test("check: clean.pdf passes (boxes painted over nothing)", async () => {
  const r = await verifyPdf(fixture("clean.pdf"));
  assert.equal(r.verdict, "PASS");
  assert.equal(r.totals.hidden, 0);
  assert.equal(r.totals.pii, 0);
});

test("check: white text on a dark banner is visible, not hidden", async () => {
  const r = await verifyPdf(fixture("banner.pdf"));
  assert.equal(r.verdict, "PASS");
  assert.equal(r.totals.hidden, 0);
});

test("check: form field values are listed and scanned for patterns", async () => {
  const r = await verifyPdf(fixture("fields.pdf"));
  assert.equal(r.verdict, "WARN");
  assert.equal(r.totals.hidden, 0);
  const others = r.pages.flatMap((p) => p.otherText);
  assert.ok(
    others.some((o) => o.kind === "form field" && o.value === "aisha.khan@example.com" && o.pii.some((x) => x.type === "email")),
    "email field value should be listed with its pattern",
  );
  assert.ok(
    others.some((o) => o.name === "contact_phone" && o.value.includes("7700 900123") && o.pii.length > 0),
    "phone field value should be listed with its pattern",
  );
  assert.equal(r.totals.otherPii, 2);
});

test("check: pattern matches in visible text warn instead of failing", async () => {
  const r = await verifyPdf(fixture("exposed.pdf"));
  assert.equal(r.verdict, "WARN");
  assert.equal(r.totals.hidden, 0);
  assert.ok(r.totals.pii >= 3, "exposed.pdf should still report its pattern matches");
});

test("check: metadata.pdf warns about author/title only", async () => {
  const r = await verifyPdf(fixture("metadata.pdf"));
  assert.equal(r.verdict, "WARN");
  assert.equal(r.totals.hidden, 0);
  assert.deepEqual(
    r.metadata.personal.map((m) => m.key).sort(),
    ["Author", "Title"],
  );
});

test("CLI: check exit code 1 on FAIL, 0 on PASS", () => {
  let code = 0;
  try {
    cli(["check", join(root, "fixtures", "leaky.pdf")]);
  } catch (e) {
    code = e.status;
  }
  assert.equal(code, 1);
  const out = cli(["check", join(root, "fixtures", "clean.pdf"), "--json"]);
  assert.equal(JSON.parse(out).verdict, "PASS");
});

test("flatten: leaks nothing, still looks like the original", async () => {
  const before = await renderRgba(fixture("leaky.pdf"), 1);
  const { bytes } = await rasterizePdf(fixture("leaky.pdf"), { scale: 2 });
  const after = await renderRgba(bytes, 1);

  const report = await verifyPdf(bytes);
  assert.equal(report.verdict, "PASS");
  assert.equal(report.totals.chars, 0);
  assert.equal(report.pages[0].hidden.length, 0);

  assert.equal(before.width, after.width);
  assert.equal(before.height, after.height);
  let diff = 0;
  const pixels = before.width * before.height;
  for (let i = 0; i < pixels; i++) {
    diff += Math.abs(before.data[i * 4] - after.data[i * 4]);
  }
  const meanDiff = diff / pixels;
  assert.ok(meanDiff < 6, `flattened page should look like the original (mean diff ${meanDiff.toFixed(2)})`);
});

test("redact --auto: blacks out PII lines and removes the text layer", async () => {
  const originalBytes = fixture("exposed.pdf");
  const { bytes, redacted } = await rasterizePdf(originalBytes, { scale: 2, auto: true });
  assert.equal(redacted.length, 3);

  const report = await verifyPdf(bytes);
  assert.equal(report.verdict, "PASS");
  assert.equal(report.totals.chars, 0);

  // Find where the email line was, then confirm those pixels are now black.
  const src = await openPdf(originalBytes);
  const items = await extractItems(await src.getPage(1));
  const emailItem = items.find((i) => i.str.includes("aisha.khan@example.com"));
  assert.ok(emailItem, "email item should exist in the original");

  const img = await renderRgba(bytes, 2);
  const vp = img.viewport;
  const [ax, ay] = vp.convertToViewportPoint(emailItem.box.x0, emailItem.box.y0);
  const [bx, by] = vp.convertToViewportPoint(emailItem.box.x1, emailItem.box.y1);
  const x0 = Math.round(Math.min(ax, bx)) + 4;
  const x1 = Math.round(Math.max(ax, bx)) - 4;
  const y0 = Math.round(Math.min(ay, by)) + 4;
  const y1 = Math.round(Math.max(ay, by)) - 4;
  let bright = 0;
  let total = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      total++;
      if (luminanceAt(img, x, y) > 60) bright++;
    }
  }
  assert.ok(total > 100, "box region should have pixels");
  assert.ok(bright / total < 0.02, `email line should be blacked out (${bright}/${total} bright pixels)`);

  // A non-sensitive line (the heading) must still be readable.
  const heading = items.find((i) => i.str.includes("MONTHLY STATEMENT"));
  const [hx0, hy0] = vp.convertToViewportPoint(heading.box.x0, heading.box.y0);
  const [hx1, hy1] = vp.convertToViewportPoint(heading.box.x1, heading.box.y1);
  let dark = 0;
  for (let y = Math.round(Math.min(hy0, hy1)); y < Math.round(Math.max(hy0, hy1)); y++) {
    for (let x = Math.round(Math.min(hx0, hx1)); x < Math.round(Math.max(hx0, hx1)); x++) {
      if (luminanceAt(img, x, y) < 128) dark++;
    }
  }
  assert.ok(dark > 50, "heading should still have visible ink");
});

test("CLI: redact writes a file that passes check", () => {
  const dir = mkdtempSync(join(tmpdir(), "rv-"));
  const outFile = join(dir, "out.pdf");
  const text = cli(["redact", join(root, "fixtures", "exposed.pdf"), outFile, "--auto"]);
  assert.match(text, /Blacked out 3 line\(s\)/);
  const report = JSON.parse(cli(["check", outFile, "--json"]));
  assert.equal(report.verdict, "PASS");
});

test("flatten: --box supplies manual redaction boxes", async () => {
  const { bytes, redacted } = await rasterizePdf(fixture("exposed.pdf"), {
    scale: 1,
    boxes: [{ x0: 54, y0: 762, x1: 260, y1: 790 }], // covers the heading
  });
  assert.equal(redacted.length, 0);
  const img = await renderRgba(bytes, 1);
  const [px, py] = img.viewport.convertToViewportPoint(100, 775);
  assert.ok(luminanceAt(img, Math.round(px), Math.round(py)) < 30, "manual box should be black");
});
