// Browser app: the same check/flatten/redact as the CLI, entirely client-side,
// plus manual redaction boxes and multi-page preview. No upload, no network.
import * as pdfjs from "pdfjs-dist/build/pdf.mjs";
import { PDFDocument } from "pdf-lib";
import {
  attachTextLuminance,
  extractItems,
  extractOps,
  extractOtherText,
  findHiddenText,
  linesOf,
  textOf,
} from "../src/extract.mjs";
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
  progress: $("progress"),
  progressFill: $("progress-fill"),
  heroToggle: $("hero-toggle"),
  heroDemo: document.querySelector(".hero-demo"),
  demoCaption: $("demo-caption"),
  verdict: $("verdict"),
  report: $("report"),
  preview: $("preview"),
  overlay: $("overlay"),
  previewWrap: $("canvas-wrap"),
  previewTools: $("preview-tools"),
  pagePrev: $("btn-page-prev"),
  pageNext: $("btn-page-next"),
  pageIndicator: $("page-indicator"),
  boxUndo: $("btn-box-undo"),
  boxClear: $("btn-box-clear"),
  boxHint: $("box-hint"),
  btnFlatten: $("btn-flatten"),
  btnRedact: $("btn-redact"),
  btnSample: $("btn-sample"),
  error: $("error"),
};

const state = {
  name: "",
  bytes: null,
  doc: null,
  page: 1,
  pageCount: 1,
  boxes: new Map(), // page number -> [{x0, y0, x1, y1}] in PDF points
  viewport: null,
};
let drag = null;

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
    const otherText = (await extractOtherText(page)).map((o) => ({ ...o, pii: scanText(o.value) }));
    pages.push({
      index: n,
      text,
      charCount: text.replace(/\s/g, "").length,
      itemCount: items.filter((i) => i.str.trim()).length,
      darkBoxCount: darkBoxes.length,
      hidden: findHiddenText(items, darkBoxes),
      pii: scanText(text),
      otherText,
    });
    page.cleanup();
  }
  return { report: summarize({ fileName: name, bytes: bytes.length, pageCount: doc.numPages, pages, info }), doc };
}

// --- preview + manual boxes ------------------------------------------------

async function showPage(n) {
  if (!state.doc) return;
  const total = state.doc.numPages;
  const pageNum = Math.min(Math.max(1, n), total);
  const page = await state.doc.getPage(pageNum);
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(2, 620 / base.width);
  const viewport = page.getViewport({ scale });
  const canvas = els.preview;
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport }).promise;

  els.overlay.width = canvas.width;
  els.overlay.height = canvas.height;
  state.viewport = viewport;
  state.page = pageNum;
  state.pageCount = total;
  els.previewWrap.hidden = false;
  els.previewTools.hidden = false;
  redrawOverlay();
  updateBoxUi();
  page.cleanup();
}

function boxCount(page = state.page) {
  return (state.boxes.get(page) || []).length;
}

function updateBoxUi() {
  els.pageIndicator.textContent = `Page ${state.page} / ${state.pageCount}`;
  els.pagePrev.disabled = state.page <= 1;
  els.pageNext.disabled = state.page >= state.pageCount;
  const n = boxCount();
  els.boxUndo.disabled = n === 0;
  els.boxClear.disabled = n === 0;
  els.boxHint.textContent =
    n === 0
      ? "Drag on the page to add a black box (e.g. over a name). Manual boxes apply to both downloads."
      : `${n} manual box${n > 1 ? "es" : ""} on this page — they will be blacked out in both downloads.`;
}

function drawRect(ctx, viewport, b, temp = false) {
  const [ax, ay] = viewport.convertToViewportPoint(b.x0, b.y0);
  const [bx, by] = viewport.convertToViewportPoint(b.x1, b.y1);
  const x = Math.min(ax, bx);
  const y = Math.min(ay, by);
  const w = Math.abs(bx - ax);
  const h = Math.abs(by - ay);
  ctx.fillStyle = temp ? "rgba(255, 107, 107, 0.35)" : "rgba(0, 0, 0, 0.86)";
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = "#ff6b6b";
  ctx.lineWidth = 1.5;
  ctx.setLineDash([4, 3]);
  ctx.strokeRect(x + 0.75, y + 0.75, Math.max(0, w - 1.5), Math.max(0, h - 1.5));
  ctx.setLineDash([]);
}

function redrawOverlay() {
  const ctx = els.overlay.getContext("2d");
  ctx.clearRect(0, 0, els.overlay.width, els.overlay.height);
  if (!state.viewport) return;
  for (const b of state.boxes.get(state.page) || []) drawRect(ctx, state.viewport, b, false);
  if (drag) {
    const x = Math.min(drag.start.x, drag.cur.x);
    const y = Math.min(drag.start.y, drag.cur.y);
    const w = Math.abs(drag.cur.x - drag.start.x);
    const h = Math.abs(drag.cur.y - drag.start.y);
    const ctx2 = els.overlay.getContext("2d");
    ctx2.fillStyle = "rgba(255, 107, 107, 0.3)";
    ctx2.fillRect(x, y, w, h);
    ctx2.strokeStyle = "#ff6b6b";
    ctx2.lineWidth = 1.5;
    ctx2.setLineDash([4, 3]);
    ctx2.strokeRect(x, y, w, h);
    ctx2.setLineDash([]);
  }
}

function pointerPos(e) {
  const r = els.overlay.getBoundingClientRect();
  return {
    x: (e.clientX - r.left) * (els.overlay.width / r.width),
    y: (e.clientY - r.top) * (els.overlay.height / r.height),
  };
}

els.overlay.addEventListener("pointerdown", (e) => {
  if (!state.doc || !state.viewport) return;
  els.overlay.setPointerCapture?.(e.pointerId);
  els.overlay.classList.add("drawing");
  drag = { start: pointerPos(e), cur: pointerPos(e) };
  redrawOverlay();
});
els.overlay.addEventListener("pointermove", (e) => {
  if (!drag) return;
  drag.cur = pointerPos(e);
  redrawOverlay();
});
function finishDrag() {
  if (!drag) return;
  const { start, cur } = drag;
  drag = null;
  els.overlay.classList.remove("drawing");
  if (Math.abs(cur.x - start.x) < 6 || Math.abs(cur.y - start.y) < 6) {
    redrawOverlay();
    return;
  }
  const toPdf = (x, y) => state.viewport.convertToPdfPoint(x, y);
  const [p0x, p0y] = toPdf(Math.min(start.x, cur.x), Math.min(start.y, cur.y));
  const [p1x, p1y] = toPdf(Math.max(start.x, cur.x), Math.max(start.y, cur.y));
  const box = {
    x0: Math.min(p0x, p1x),
    y0: Math.min(p0y, p1y),
    x1: Math.max(p0x, p1x),
    y1: Math.max(p0y, p1y),
  };
  const list = state.boxes.get(state.page) || [];
  list.push(box);
  state.boxes.set(state.page, list);
  redrawOverlay();
  updateBoxUi();
}
els.overlay.addEventListener("pointerup", finishDrag);
els.overlay.addEventListener("pointercancel", finishDrag);
els.pagePrev.addEventListener("click", () => showPage(state.page - 1));
els.pageNext.addEventListener("click", () => showPage(state.page + 1));
els.boxUndo.addEventListener("click", () => {
  const list = state.boxes.get(state.page) || [];
  list.pop();
  if (list.length) state.boxes.set(state.page, list);
  else state.boxes.delete(state.page);
  redrawOverlay();
  updateBoxUi();
});
els.boxClear.addEventListener("click", () => {
  state.boxes.delete(state.page);
  redrawOverlay();
  updateBoxUi();
});

// --- rasterize -------------------------------------------------------------

function canvasBytes(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(async (blob) => {
      if (!blob) return reject(new Error("Could not encode page image."));
      resolve(new Uint8Array(await blob.arrayBuffer()));
    }, "image/png");
  });
}

async function rasterize(bytes, { auto = false, scale = 2, onProgress, boxes } = {}) {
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

    const pageBoxes = [...((boxes?.get?.(n) || []))];
    if (auto) {
      const lines = linesOf(await extractItems(page));
      for (const line of lines) {
        if (!scanText(line.text).length) continue;
        redacted.push({ page: n, text: line.text.trim() });
        const b = line.box;
        pageBoxes.push({ x0: b.x0 - 3, y0: b.y0 - 3, x1: b.x1 + 3, y1: b.y1 + 3 });
      }
    }

    if (pageBoxes.length) {
      ctx.fillStyle = "#000000";
      for (const b of pageBoxes) {
        const [ax, ay] = viewport.convertToViewportPoint(b.x0, b.y0);
        const [bx, by] = viewport.convertToViewportPoint(b.x1, b.y1);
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

// --- report ----------------------------------------------------------------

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
      const row = el("div", { class: "line" }, [
        el("span", { class: "pg", text: `page ${h.page}` }),
        el("code", { text: JSON.stringify(h.str) }),
      ]);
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
      const row = el("div", { class: "line" }, [
        el("span", { class: "pg", text: `page ${h.page}` }),
        el("span", { class: "kind", text: h.type }),
        el("code", { text: JSON.stringify(h.value) }),
      ]);
      row.style.setProperty("--i", String(Math.min(hidden.length + i, 6)));
      frag.append(row);
    });
  }

  const others = r.pages.flatMap((p) => (p.otherText || []).map((o) => ({ page: p.index, ...o })));
  if (others.length) {
    const flagged = others.some((o) => o.pii.length);
    frag.append(
      el("h2", { class: `sec ${flagged ? "warn" : ""}`, text: `FORM FIELDS & ANNOTATIONS (${others.length})` }),
      el("p", { class: "hint", text: "Stored outside the page text layer — scanned for patterns:" }),
    );
    others.forEach((o, i) => {
      const row = el("div", { class: "line" }, [
        el("span", { class: "pg", text: `page ${o.page}` }),
        el("span", { class: "kind", text: o.kind }),
        el("code", { text: `${o.name}: ${JSON.stringify(o.value)}` }),
        o.pii.length ? el("span", { class: "pill", text: o.pii.map((x) => x.type).join(", ") }) : null,
      ]);
      row.style.setProperty("--i", String(Math.min(hidden.length + pii.length + i, 6)));
      frag.append(row);
    });
  }

  if (r.metadata.personal.length) {
    frag.append(el("h2", { class: "sec warn", text: `METADATA (${r.metadata.personal.length})` }));
    r.metadata.personal.forEach((m, i) => {
      const note = m.source === "field" ? "" : ` (${m.source})`;
      const row = el("div", { class: "line" }, [
        el("span", { class: "kind", text: m.key }),
        el("code", { text: JSON.stringify(m.value) + note }),
      ]);
      row.style.setProperty("--i", String(Math.min(pii.length + others.length + i, 6)));
      frag.append(row);
    });
  }

  frag.append(el("h2", { class: "sec", text: "NEXT STEP" }));
  if (r.verdict === "FAIL") {
    frag.append(
      el("p", { class: "hint" }, [
        hidden.length ? "A black rectangle does not delete text. " : "",
        "Flatten to images so nothing survives except the pixels — or redact lines matching the patterns above first.",
      ]),
    );
  } else if (r.verdict === "WARN") {
    frag.append(
      el("p", {
        class: "hint",
        text: "No text hidden under a dark box. Review the pattern matches, form fields/annotations and metadata above; redact PII lines if they should not be shared, or flatten to drop the text layer, fields, annotations and metadata entirely.",
      }),
    );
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
  els.progress.hidden = !busy;
  els.progress.classList.toggle("indeterminate", busy);
  if (!busy) els.progressFill.style.transform = "scaleX(0)";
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
    const { report, doc } = await check(state.bytes, state.name);
    state.doc = doc;
    await showPage(Math.min(state.page, doc.numPages));
    els.verdict.replaceChildren(verdictBadge(report.verdict));
    els.report.replaceChildren(renderReport(report));
    els.btnFlatten.disabled = false;
    els.btnRedact.disabled = false;
    setStatus(
      report.verdict === "PASS"
        ? "Passed."
        : report.verdict === "FAIL"
          ? "This file leaks what the boxes were meant to hide."
          : report.totals.pii > 0 || report.totals.otherPii > 0
            ? "No hidden text, but pattern matches need a look."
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
      boxes: state.boxes,
      onProgress: ({ page, pages }) => {
        setStatus(`${verb} page ${page} of ${pages}…`, true);
        els.progress.classList.remove("indeterminate");
        els.progressFill.style.transform = `scaleX(${page / pages})`;
      },
    });
    const manual = [...state.boxes.values()].reduce((n, list) => n + list.length, 0);
    const base = state.name.replace(/\.pdf$/i, "");
    const outName = `${base}-${kind === "redact" ? "redacted" : "safe"}.pdf`;
    download(bytes, outName);
    const parts = [];
    if (manual) parts.push(`${manual} manual box${manual > 1 ? "es" : ""} blacked out`);
    if (redacted.length)
      parts.push(
        `${redacted.length} pattern line(s) blacked out: ` + redacted.map((r) => `p${r.page} ${JSON.stringify(r.text)}`).join("; "),
      );
    const savedMsg =
      `Saved ${outName}: page images only, no text layer, no metadata` +
      (parts.length ? ` — ${parts.join("; ")}.` : ".") +
      (kind === "redact" ? " Names are not auto-detected — check the result." : "");
    setStatus(savedMsg + " Re-checking…", true);
    const { report, doc } = await check(bytes, outName);
    state.doc = doc;
    await showPage(1);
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
  state.boxes = new Map();
  state.page = 1;
  state.doc = null;
  els.fileName.textContent = state.name;
  els.panel.hidden = false;
  els.previewWrap.hidden = true;
  els.previewTools.hidden = true;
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

// --- hero demo: reveal / re-hide the text under the bars -------------------

const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
let heroAuto = !reduceMotion.matches;
let heroTimer = null;

function setRevealed(on) {
  if (!els.heroDemo) return;
  els.heroDemo.dataset.revealed = on ? "true" : "false";
  els.heroToggle.setAttribute("aria-pressed", on ? "true" : "false");
  els.heroToggle.textContent = on ? "Hide the text again" : "Reveal hidden text";
  els.demoCaption.textContent = on
    ? "Every word is still in the file — selectable, copy-pasteable."
    : "Looks redacted… but a black box only paints over the text.";
}

if (els.heroToggle && els.heroDemo) {
  els.heroToggle.addEventListener("click", () => {
    heroAuto = false;
    if (heroTimer) clearInterval(heroTimer);
    setRevealed(els.heroDemo.dataset.revealed !== "true");
  });
  if (heroAuto) {
    let on = false;
    setRevealed(false);
    heroTimer = setInterval(() => {
      on = !on;
      setRevealed(on);
    }, 4200);
    reduceMotion.addEventListener?.("change", (e) => {
      if (e.matches) {
        heroAuto = false;
        if (heroTimer) clearInterval(heroTimer);
        setRevealed(false);
      }
    });
  }
}

// --- ambient: pointer spotlight + card spotlight --------------------------

const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
if (finePointer && !reduceMotion.matches) {
  let raf = 0;
  let mx = 0;
  let my = 0;
  window.addEventListener(
    "pointermove",
    (e) => {
      mx = e.clientX;
      my = e.clientY;
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const root = document.documentElement.style;
        root.setProperty("--mx", `${mx}px`);
        root.setProperty("--my", `${my}px`);
      });
    },
    { passive: true },
  );
  for (const card of document.querySelectorAll(".notes .card")) {
    card.addEventListener(
      "pointermove",
      (e) => {
        const r = card.getBoundingClientRect();
        card.style.setProperty("--cx", `${e.clientX - r.left}px`);
        card.style.setProperty("--cy", `${e.clientY - r.top}px`);
      },
      { passive: true },
    );
  }
}

// --- scroll reveal for the info cards -------------------------------------

if (!reduceMotion.matches && "IntersectionObserver" in window) {
  const cards = [...document.querySelectorAll(".notes .card")];
  cards.forEach((c, i) => c.style.setProperty("--i", String(i)));
  document.body.classList.add("motion-ready");
  const io = new IntersectionObserver(
    (entries) => {
      for (const en of entries) {
        if (en.isIntersecting) {
          en.target.classList.add("in");
          io.unobserve(en.target);
        }
      }
    },
    { threshold: 0.12 },
  );
  cards.forEach((c) => io.observe(c));
}
