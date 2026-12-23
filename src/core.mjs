// Environment-agnostic report building: shared by the CLI and the browser app.
import { scanText } from "./pii.mjs";

const PERSONAL_KEYS = ["Author", "Title", "Subject", "Keywords"];
// Bookkeeping fields every PDF has: dates and tool names are not leaks.
const SKIP_SCAN_KEYS = new Set([
  "CreationDate",
  "ModDate",
  "Producer",
  "Creator",
  "PDFFormatVersion",
  "Language",
]);

export function metadataFindings(info = {}) {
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
  return {
    personal,
    creator: info.Creator || null,
    producer: info.Producer || null,
  };
}

export function summarize({ fileName, bytes, pageCount, pages, info = {} }) {
  const meta = metadataFindings(info);
  const hiddenTotal = pages.reduce((n, p) => n + p.hidden.length, 0);
  const piiTotal = pages.reduce((n, p) => n + p.pii.length, 0);
  const chars = pages.reduce((n, p) => n + p.charCount, 0);
  const otherTotal = pages.reduce((n, p) => n + (p.otherText?.length || 0), 0);
  const otherPiiTotal = pages.reduce(
    (n, p) => n + (p.otherText || []).reduce((m, o) => m + o.pii.length, 0),
    0,
  );

  const reasons = [];
  if (hiddenTotal) reasons.push(`${hiddenTotal} text item(s) hidden under dark boxes`);
  if (piiTotal) reasons.push(`${piiTotal} personal-data pattern(s) in the text layer (review)`);
  if (otherPiiTotal) reasons.push(`${otherPiiTotal} personal-data pattern(s) in form fields or annotations (review)`);
  if (meta.personal.length) reasons.push(`${meta.personal.length} personal field(s) in document metadata`);

  // Only text hidden under a dark box is a definite leak. Pattern matches in
  // visible text, form fields, annotations and metadata can be legitimate
  // (a public form's phone number, an author field), so they warn instead of
  // failing.
  let verdict = "PASS";
  if (hiddenTotal) verdict = "FAIL";
  else if (piiTotal || otherPiiTotal || meta.personal.length) verdict = "WARN";

  return {
    fileName,
    bytes,
    pageCount,
    pages,
    metadata: { info, personal: meta.personal, creator: meta.creator, producer: meta.producer },
    totals: { hidden: hiddenTotal, pii: piiTotal, other: otherTotal, otherPii: otherPiiTotal, chars },
    verdict,
    reasons,
  };
}
