// The check: is anything still recoverable from this "redacted" PDF?
import { attachTextLuminance, extractItems, extractOps, extractOtherText, findHiddenText, openPdf, textOf } from "./pdf.mjs";
import { scanText } from "./pii.mjs";
import { summarize } from "./core.mjs";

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
    const { darkBoxes, runs } = await extractOps(page);
    attachTextLuminance(items, runs);
    const hidden = findHiddenText(items, darkBoxes);
    const text = textOf(items);
    const otherText = (await extractOtherText(page)).map((o) => ({
      ...o,
      pii: scanText(o.value),
    }));
    pages.push({
      index: n,
      text,
      charCount: text.replace(/\s/g, "").length,
      itemCount: items.filter((i) => i.str.trim()).length,
      darkBoxCount: darkBoxes.length,
      hidden,
      pii: scanText(text),
      otherText,
    });
    page.cleanup();
  }

  return summarize({ fileName, bytes: bytes.length, pageCount: doc.numPages, pages, info });
}
