// The check: is anything still recoverable from this "redacted" PDF?
import { extractDarkBoxes, extractItems, findHiddenText, openPdf, textOf } from "./pdf.mjs";
import { scanText } from "./pii.mjs";

const PERSONAL_KEYS = ["Author", "Title", "Subject", "Keywords"];
// Bookkeeping fields every PDF has: dates and tool names are not leaks.
const SKIP_SCAN_KEYS = new Set(["CreationDate", "ModDate", "Producer", "Creator", "PDFFormatVersion", "Language"]);

export async function verifyPdf(bytes, { fileName = "input.pdf" } = {}) {
  const doc = await openPdf(bytes);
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
    const darkBoxes = await extractDarkBoxes(page);
    const hidden = findHiddenText(items, darkBoxes);
    const text = textOf(items);
    pages.push({
      index: n,
      text,
      charCount: text.replace(/\s/g, "").length,
      itemCount: items.filter((i) => i.str.trim()).length,
      darkBoxCount: darkBoxes.length,
      hidden,
      pii: scanText(text),
    });
    page.cleanup();
  }

  const metaLines = [];
  const personal = [];
  for (const key of PERSONAL_KEYS) {
    const value = info[key];
    if (typeof value === "string" && value.trim()) {
      personal.push({ key, value: value.trim(), source: "field" });
    }
  }
  // Metadata values can also carry a phone/email/ID.
  for (const [key, value] of Object.entries(info)) {
    if (SKIP_SCAN_KEYS.has(key)) continue;
    if (typeof value !== "string" || !value.trim()) continue;
    for (const hit of scanText(value)) {
      personal.push({ key, value: hit.value, source: hit.type });
    }
  }
  metaLines.push({
    creator: info.Creator || null,
    producer: info.Producer || null,
  });

  const hiddenTotal = pages.reduce((n, p) => n + p.hidden.length, 0);
  const piiTotal = pages.reduce((n, p) => n + p.pii.length, 0);
  const chars = pages.reduce((n, p) => n + p.charCount, 0);

  const reasons = [];
  if (hiddenTotal) reasons.push(`${hiddenTotal} text item(s) hidden under dark boxes`);
  if (piiTotal) reasons.push(`${piiTotal} personal-data pattern(s) in the text layer`);
  if (personal.length) reasons.push(`${personal.length} personal field(s) in document metadata`);

  let verdict = "PASS";
  if (hiddenTotal || piiTotal) verdict = "FAIL";
  else if (personal.length) verdict = "WARN";

  return {
    fileName,
    bytes: bytes.length,
    pageCount: doc.numPages,
    pages,
    metadata: { info, personal, creator: metaLines[0].creator, producer: metaLines[0].producer },
    totals: { hidden: hiddenTotal, pii: piiTotal, chars },
    verdict,
    reasons,
  };
}
