// Generates the sample PDFs used by the tests and the demo.
// leaky.pdf      -> sensitive text with a black rectangle drawn on top (the classic broken redaction)
// clean.pdf      -> same layout, sensitive text never added to the file
// metadata.pdf   -> no body text, but author/title metadata still leaks a name
// exposed.pdf    -> sensitive text fully visible, no boxes: input for `redact --auto`
// banner.pdf     -> white text on a dark blue banner: visible design, NOT a leak
// fields.pdf     -> clean page, but AcroForm field values carry an email and phone
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

const SENSITIVE = [
  "Client: Aisha Khan",
  "Account: 4417 8802 9931 5521",
  "Email: aisha.khan@example.com",
  "Phone: +44 7700 900123",
];

async function buildLeaky() {
  const doc = await PDFDocument.create();
  doc.setTitle("Statement - Aisha Khan");
  doc.setAuthor("Aisha Khan");
  doc.setSubject("Account statement");
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]); // A4
  page.drawText("MONTHLY STATEMENT", { x: 60, y: 770, size: 16, font });
  page.drawText("Please keep this document safe.", { x: 60, y: 740, size: 11, font });

  let y = 690;
  for (const line of SENSITIVE) {
    page.drawText(line, { x: 60, y, size: 12, font });
    // The "redaction": a solid black box painted over the text.
    page.drawRectangle({
      x: 54,
      y: y - 5,
      width: 340,
      height: 20,
      color: rgb(0, 0, 0),
    });
    y -= 46;
  }
  page.drawText("Balance: 12,480.00", { x: 60, y: 420, size: 12, font });

  writeFileSync(join(here, "leaky.pdf"), await doc.save());
}

async function buildClean() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  page.drawText("MONTHLY STATEMENT", { x: 60, y: 770, size: 16, font });
  page.drawText("Please keep this document safe.", { x: 60, y: 740, size: 11, font });

  let y = 690;
  for (let i = 0; i < SENSITIVE.length; i++) {
    // Black box only: nothing was ever written underneath.
    page.drawRectangle({ x: 54, y: y - 5, width: 340, height: 20, color: rgb(0, 0, 0) });
    y -= 46;
  }
  page.drawText("Balance: 12,480.00", { x: 60, y: 420, size: 12, font });

  writeFileSync(join(here, "clean.pdf"), await doc.save());
}

async function buildMetadataLeak() {
  const doc = await PDFDocument.create();
  doc.setAuthor("Aisha Khan");
  doc.setTitle("Statement - Aisha Khan");
  doc.setCreator("HomeScanner 1.0");
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  page.drawRectangle({ x: 54, y: 600, width: 340, height: 200, color: rgb(0, 0, 0) });
  page.drawText("", { x: 60, y: 400, size: 12, font });
  writeFileSync(join(here, "metadata.pdf"), await doc.save());
}

async function buildExposed() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  page.drawText("MONTHLY STATEMENT", { x: 60, y: 770, size: 16, font });
  let y = 690;
  for (const line of SENSITIVE) {
    page.drawText(line, { x: 60, y, size: 12, font });
    y -= 46;
  }
  page.drawText("Balance: 12,480.00", { x: 60, y: 420, size: 12, font });
  writeFileSync(join(here, "exposed.pdf"), await doc.save());
}

async function buildBanner() {
  const doc = await PDFDocument.create();
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([595, 842]);
  // A dark section header with white text drawn on top: readable, not hidden.
  page.drawRectangle({ x: 40, y: 740, width: 515, height: 40, color: rgb(0.04, 0.16, 0.34) });
  page.drawText("Part I", { x: 56, y: 752, size: 16, font: bold, color: rgb(1, 1, 1) });
  page.drawText("Public heading only", { x: 56, y: 700, size: 12, font: bold });
  writeFileSync(join(here, "banner.pdf"), await doc.save());
}

async function buildFields() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  page.drawText("CONTACT FORM", { x: 60, y: 770, size: 16, font });
  page.drawText("Please complete all fields.", { x: 60, y: 745, size: 11, font });
  const form = doc.getForm();
  const email = form.createTextField("contact_email");
  email.setText("aisha.khan@example.com");
  email.addToPage(page, { x: 60, y: 650, width: 300, height: 24 });
  const phone = form.createTextField("contact_phone");
  phone.setText("+44 7700 900123");
  phone.addToPage(page, { x: 60, y: 590, width: 220, height: 24 });
  writeFileSync(join(here, "fields.pdf"), await doc.save());
}

await buildLeaky();
await buildClean();
await buildMetadataLeak();
await buildExposed();
await buildBanner();
await buildFields();
console.log("fixtures written to", here);
