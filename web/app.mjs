// Browser app: the same check/flatten/redact as the CLI, entirely client-side.
// No fetch(), no upload. The PDF bytes never leave this tab.
import * as pdfjs from "pdfjs-dist/build/pdf.mjs";
import { PDFDocument } from "pdf-lib";
import { attachTextLuminance, extractItems, extractOps, findHiddenText, linesOf, textOf } from "../src/extract.mjs";
import { scanText } from "../src/pii.mjs";
import { summarize } from "../src/core.mjs";

const { OPS } = pdfjs;
const asset = (p) => new URL(p, document.baseURI).href;
pdfjs.GlobalWorkerOptions.workerSrc = asset("pdf.worker.min.mjs");

const $ = (id) => document.getElementById(id);
const els = {
  file: $("file"),
  drop: $("drop"),
  panel: $("panel"),
  fileName: $("fileName"),
  status: $("status"),
  spinner: $("spinner"),
  btnSample: $("btn-sample"),
  verdict: $("verdict"),
  report: $("report"),
  preview: $("preview"),
  btnFlatten: $("btn-flatten"),
  btnRedact: $("btn-redact"),
  error: $("error"),
};

const state = { name: "", bytes: null };

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else node.setAttribute(k, v);
  }
  for (const c of [].concat(children)) {
    if (c == null) continue;
    node.append(typeof c === "string" ? document.createTextNode(c) : c);
  }
  return node;
}

function loadDoc(bytes) {
  return pdfjs
    .getDocument({
      data: bytes.slice(),
      standardFontDataUrl: asset("standard_fonts/"),
      cMapUrl: asset("cmaps/"),
      cMapPacked: true,
      wasmUrl: asset("wasm/"),
      isEvalSupported: false,
      useSystemFonts: true,
    })
    .promise;
}

async function check(bytes, name) {
  const doc = await loadDoc(bytes);
  let info = {};
  try {
    info = (await doc.getMetadata()).info || {};
  } catch {
    info = {};
  }
  const pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const items = await extractItems(page);
    const { darkBoxes, runs } = await extractOps(page, OPS);
    attachTextLuminance(items, runs);
    const text = textOf(items);
    pages.push({
      index: n,
      text,
      charCount: text.replace(/\s/g, "").length,
      itemCount: items.filter((i) => i.str.trim()).length,
      darkBoxCount: darkBoxes.length,
      hidden: findHiddenText(items, darkBoxes),
      pii: scanText(text),
    });
    if (n === 1) await drawPreview(page);
    page.cleanup();
  }
  return summarize({ fileName: name, bytes: bytes.length, pageCount: doc.numPages, pages, info });
}

async function drawPreview(page) {
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(2, 620 / base.width);
  const viewport = page.getViewport({ scale });
  const canvas = els.preview;
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  canvas.hidden = false;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport }).promise;
}

function canvasBytes(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(async (blob) => {
      if (!blob) return reject(new Error("Could not encode page image."));
      resolve(new Uint8Array(await blob.arrayBuffer()));
    }, "image/png");
  });
}

async function rasterize(bytes, { auto = false, scale = 2, onProgress } = {}) {
  const doc = await loadDoc(bytes);
  const out = await PDFDocument.create();
  out.setCreator("redact-verify");
  out.setProducer("redact-verify");
  const redacted = [];

  for (let n = 1; n <= doc.numPages; n++) {
    onProgress?.({ page: n, pages: doc.numPages });
    const page = await doc.getPage(n);
    const viewport = page.getViewport({ scale });
    const base = page.getViewport({ scale: 1 });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext: ctx, viewport }).promise;

    if (auto) {
      const lines = linesOf(await extractItems(page));
      ctx.fillStyle = "#000000";
      for (const line of lines) {
        if (!scanText(line.text).length) continue;
        redacted.push({ page: n, text: line.text.trim() });
        const b = line.box;
        const [ax, ay] = viewport.convertToViewportPoint(b.x0 - 3, b.y0 - 3);
        const [bx, by] = viewport.convertToViewportPoint(b.x1 + 3, b.y1 + 3);
        ctx.fillRect(
          Math.min(ax, bx) - 1,
          Math.min(ay, by) - 1,
          Math.abs(bx - ax) + 2,
          Math.abs(by - ay) + 2,
        );
      }
    }

    const png = await canvasBytes(canvas);
    const img = await out.embedPng(png);
    const newPage = out.addPage([base.width, base.height]);
    newPage.drawImage(img, { x: 0, y: 0, width: base.width, height: base.height });
    page.cleanup();
  }
  return { bytes: await out.save(), redacted };
}

function verdictBadge(verdict) {
  const cls = verdict === "FAIL" ? "fail" : verdict === "WARN" ? "warn" : "pass";
  return el("span", { class: `badge ${cls}`, text: verdict });
}

function renderReport(r) {
  const frag = document.createDocumentFragment();
  frag.append(
    el("div", { class: "verdict-row" }, [
      el("span", { class: "meta", text: `${r.pageCount} page(s) · ${r.totals.chars} chars in text layer` }),
    ]),
  );

  const hidden = r.pages.flatMap((p) => p.hidden.map((h) => ({ page: p.index, ...h })));
  if (hidden.length) {
    frag.append(
      el("h2", { class: "sec fail", text: `TEXT HIDDEN UNDER DARK BOXES (${hidden.length})` }),
      el("p", { class: "hint", text: "Still selectable / copy-pasteable from the file:" }),
    );
    hidden.forEach((h, i) => {
      const row = el("div", { class: "line" }, [el("span", { class: "pg", text: `page ${h.page}` }), el("code", { text: JSON.stringify(h.str) })]);
      row.style.setProperty("--i", String(Math.min(i, 6)));
      frag.append(row);
    });
  }

  const pii = r.pages.flatMap((p) => p.pii.map((h) => ({ page: p.index, ...h })));
  if (pii.length) {
    frag.append(
      el("h2", { class: `sec ${hidden.length ? "fail" : "warn"}`, text: `PERSONAL-DATA PATTERNS (${pii.length})` }),
      el("p", { class: "hint", text: "In the text layer — review whether these should be shared:" }),
    );
    pii.forEach((h, i) => {
      const row = el("div", { class: "line" }, [el("span", { class: "pg", text: `page ${h.page}` }), el("span", { class: "kind", text: h.type }), el("code", { text: JSON.stringify(h.value) })]);
      row.style.setProperty("--i", String(Math.min(hidden.length + i, 6)));
      frag.append(row);
    });
  }

  if (r.metadata.personal.length) {
    frag.append(el("h2", { class: "sec warn", text: `METADATA (${r.metadata.personal.length})` }));
    r.metadata.personal.forEach((m, i) => {
      const note = m.source === "field" ? "" : ` (${m.source})`;
      const row = el("div", { class: "line" }, [el("span", { class: "kind", text: m.key }), el("code", { text: JSON.stringify(m.value) + note })]);
      row.style.setProperty("--i", String(Math.min(pii.length + i, 6)));
      frag.append(row);
    });
  }

  frag.append(el("h2", { class: "sec", text: "NEXT STEP" }));
  if (r.verdict === "FAIL") {
    frag.append(
      el("p", { class: "hint" }, [
        hidden.length
          ? "A black rectangle does not delete text. "
          : "",
        "Flatten to images so nothing survives except the pixels — or redact lines matching the patterns above first.",
      ]),
    );
  } else if (r.verdict === "WARN") {
    frag.append(el("p", { class: "hint", text: "No text hidden under a dark box. Review the pattern matches and metadata above; redact PII lines if they should not be shared, or flatten to drop the text layer and metadata entirely." }));
  } else if (r.totals.chars === 0) {
    frag.append(el("p", { class: "hint good", text: "No text layer — the file is flat image data. Nothing to recover." }));
  } else {
    frag.append(el("p", { class: "hint good", text: `No hidden text and no personal-data patterns found. ${r.totals.chars} chars of ordinary text remain.` }));
  }
  return frag;
}

function showError(message) {
  els.error.textContent = message;
  els.error.hidden = !message;
}

function setStatus(message, busy = false) {
  els.status.textContent = message;
  els.spinner.hidden = !busy;
}

function download(bytes, name) {
  const blob = new Blob([bytes], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const a = el("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

async function runCheck() {
  showError("");
  setStatus("Checking…", true);
  els.verdict.replaceChildren();
  els.report.replaceChildren();
  try {
    const report = await check(state.bytes, state.name);
    els.verdict.replaceChildren(verdictBadge(report.verdict));
    els.report.replaceChildren(renderReport(report));
    els.btnFlatten.disabled = false;
    els.btnRedact.disabled = false;
    setStatus(
      report.verdict === "PASS"
        ? "Passed."
        : report.verdict === "FAIL"
          ? "This file leaks what the boxes were meant to hide."
          : report.totals.pii > 0
            ? "No hidden text, but pattern matches in the text layer need a look."
            : "Metadata still identifies this file.",
      false,
    );
  } catch (err) {
    showError(`Could not read this PDF: ${err.message}`);
    setStatus("", false);
  }
}

async function runAction(kind) {
  showError("");
  const verb = kind === "redact" ? "Redacting" : "Flattening";
  setStatus(`${verb} pages…`, true);
  els.btnFlatten.disabled = true;
  els.btnRedact.disabled = true;
  try {
    const { bytes, redacted } = await rasterize(state.bytes, {
      auto: kind === "redact",
      onProgress: ({ page, pages }) => setStatus(`${verb} page ${page} of ${pages}…`, true),
    });
    const base = state.name.replace(/\.pdf$/i, "");
    const outName = `${base}-${kind === "redact" ? "redacted" : "safe"}.pdf`;
    download(bytes, outName);
    const savedMsg =
      kind === "flatten"
        ? `Saved ${outName}: page images only, no text layer, no metadata.`
        : `Saved ${outName} with ${redacted.length} line(s) blacked out: ` +
          redacted.map((r) => `p${r.page} ${JSON.stringify(r.text)}`).join("; ") +
          ". Names are not auto-detected — check the result.";
    setStatus(savedMsg + " Re-checking…", true);
    // Re-check the produced file so the page shows the outcome.
    const report = await check(bytes, outName);
    els.verdict.replaceChildren(verdictBadge(report.verdict));
    els.report.replaceChildren(renderReport(report));
    setStatus(savedMsg, false);
  } catch (err) {
    showError(`Failed: ${err.message}`);
    setStatus("", false);
  } finally {
    els.btnFlatten.disabled = false;
    els.btnRedact.disabled = false;
  }
}

async function loadBytes(bytes, name) {
  showError("");
  if (bytes.length > 25 * 1024 * 1024) {
    showError("That file is larger than 25 MB — too big for the browser version. Use the CLI instead.");
    return;
  }
  state.name = name || "document.pdf";
  state.bytes = bytes;
  els.fileName.textContent = state.name;
  els.panel.hidden = false;
  els.preview.hidden = true;
  await runCheck();
}

async function onFile(file) {
  if (!file) return;
  const buf = await file.arrayBuffer();
  await loadBytes(new Uint8Array(buf), file.name || "document.pdf");
}

els.file.addEventListener("change", (e) => onFile(e.target.files?.[0]));
els.drop.addEventListener("dragover", (e) => {
  e.preventDefault();
  els.drop.classList.add("over");
});
els.drop.addEventListener("dragleave", () => els.drop.classList.remove("over"));
els.drop.addEventListener("drop", (e) => {
  e.preventDefault();
  els.drop.classList.remove("over");
  onFile(e.dataTransfer?.files?.[0]);
});
els.btnFlatten.addEventListener("click", () => runAction("flatten"));
els.btnRedact.addEventListener("click", () => runAction("redact"));
els.btnSample.addEventListener("click", async () => {
  showError("");
  try {
    const res = await fetch("sample-leaky.pdf");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await loadBytes(new Uint8Array(await res.arrayBuffer()), "sample-leaky.pdf");
  } catch (err) {
    showError(`Could not load the sample: ${err.message}`);
  }
});
