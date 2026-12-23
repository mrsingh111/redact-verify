// Node-only PDF loading. Content extraction lives in ./extract.mjs so the
// browser app can reuse it with the browser build of pdf.js.
import { OPS, getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { extractOps as extractOpsWithOps } from "./extract.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const STANDARD_FONTS = join(here, "..", "node_modules", "pdfjs-dist", "standard_fonts") + "/";

export async function openPdf(bytes) {
  return getDocument({
    data: new Uint8Array(bytes),
    standardFontDataUrl: STANDARD_FONTS,
    isEvalSupported: false,
    useSystemFonts: true,
  }).promise;
}

export async function extractOps(page) {
  return extractOpsWithOps(page, OPS);
}

export {
  attachTextLuminance,
  coverage,
  extractItems,
  extractOtherText,
  findHiddenText,
  linesOf,
  textOf,
} from "./extract.mjs";
