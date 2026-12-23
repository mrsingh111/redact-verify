// Builds out/demo-leak.pdf: a fake 2-page "statement" whose sensitive lines
// are covered with solid black boxes (the classic broken redaction).
// All data is made up (example.com email, 4111 test card, invalid SSN range).
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "out");
mkdirSync(outDir, { recursive: true });

const doc = await PDFDocument.create();
doc.setTitle("Statement - Jordan Testerson");
doc.setAuthor("Jordan Testerson");
doc.setSubject("Account statement (specimen)");
doc.setCreator("make-demo.mjs");

const font = await doc.embedFont(StandardFonts.Helvetica);
const bold = await doc.embedFont(StandardFonts.HelveticaBold);
const A4 = [595, 842];

function box(page, text, y, { size = 12, x = 60 } = {}) {
  page.drawText(text, { x, y, size, font });
  // The "redaction": a black rectangle on top of the text.
  page.drawRectangle({ x: x - 6, y: y - 5, width: 480, height: size + 9, color: rgb(0, 0, 0) });
}

// --- page 1: personal details under boxes ---
const p1 = doc.addPage(A4);
p1.drawText("SPECIMEN - FAKE DATA", { x: 60, y: 790, size: 9, font, color: rgb(0.6, 0.1, 0.1) });
p1.drawText("ACCOUNT STATEMENT", { x: 60, y: 760, size: 16, font: bold });
p1.drawText("Statement period: 1 - 31 December 2026", { x: 60, y: 735, size: 11, font });

let y = 680;
for (const line of [
  "Client: Jordan Testerson",
  "Account: 4111 1111 1111 1111",
  "Email: jordan.testerson@example.com",
  "Phone: +1 202-555-0123",
]) {
  box(p1, line, y);
  y -= 44;
}

p1.drawText("Opening balance", { x: 60, y: 480, size: 11, font });
p1.drawText("12,480.00", { x: 420, y: 480, size: 11, font });
p1.drawText("Closing balance", { x: 60, y: 455, size: 11, font, color: rgb(0.1, 0.25, 0.5) });
p1.drawText("11,932.50", { x: 420, y: 455, size: 11, font });

// --- page 2: more sensitive fields + a visible one it should not touch ---
const p2 = doc.addPage(A4);
p2.drawText("SPECIMEN - FAKE DATA", { x: 60, y: 790, size: 9, font, color: rgb(0.6, 0.1, 0.1) });
p2.drawText("TRANSFER DETAILS", { x: 60, y: 760, size: 16, font: bold });
p2.drawText("Payee: J. Testerson", { x: 60, y: 715, size: 12, font });

let z = 675;
for (const line of ["IBAN: GB29 NWBK 6016 1331 9268 19", "Tax ID: 000-12-3456"]) {
  box(p2, line, z);
  z -= 44;
}

p2.drawText("Reference: invoice 2026-0042", { x: 60, y: 560, size: 12, font });
p2.drawText("Amount: 547.50", { x: 60, y: 535, size: 12, font });

const bytes = await doc.save();
const file = join(outDir, "demo-leak.pdf");
writeFileSync(file, bytes);
console.log("wrote", file, `(${bytes.length} bytes)`);
