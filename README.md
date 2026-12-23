# redact-verify

<p align="center">
  <img src="docs/logo.png" width="420" alt="redact-verify logo: a black redaction bar over dark red text lines" />
</p>

**Does your "redacted" PDF still give up the text under the black boxes? Check in one command.**

A black rectangle drawn on top of text does not delete the text. The words are
still in the file, still selectable, still copy-pasteable. This is how real
court filings, bank statements and IDs leak — and it is the single most common
redaction mistake there is.

`redact-verify` is a local, offline tool that:

1. **checks** a PDF and shows you every string that is still recoverable —
   flagging text that sits under a dark box, personal-data patterns
   (emails, card/account numbers, phone numbers, IBANs, SSNs), and identifying
   metadata;
2. **flattens** the file to page images, so nothing survives except the pixels
   (visually identical, text layer gone, metadata gone);
3. **redacts** what it can find — blacking out lines that match personal-data
   patterns, plus any boxes you draw on the preview (or pass to the CLI) —
   before flattening.

In the browser app you can drag black boxes over anything the patterns miss
(names, addresses, signatures) on any page, and both downloads honor them.

No uploads, no accounts, no network calls. It runs on your machine.

**Try it in your browser (nothing is uploaded):
<https://mrsingh111.github.io/redact-verify/>**

[![redact-verify web app](docs/screenshot.png)](https://mrsingh111.github.io/redact-verify/)

![redact-verify in the terminal](docs/demo.png)

```
$ redact-verify check leaked.pdf

FAIL  leaked.pdf
  1 page · 1.2 KB · text layer: 147 chars

  TEXT HIDDEN UNDER DARK BOXES (4)
  Still selectable / copy-pasteable from the file:
  page 1  "Client: Aisha Khan"
  page 1  "Account: 4417 8802 9931 5521"
  page 1  "Email: aisha.khan@example.com"
  page 1  "Phone: +44 7700 900123"

  PERSONAL-DATA PATTERNS (3)
  page 1  card/account number  "4417 8802 9931 5521"
  page 1  email                "aisha.khan@example.com"
  page 1  phone/ID number      "+44 7700 900123"

  METADATA (3)
  Author     "Aisha Khan"
  Title      "Statement - Aisha Khan"
  Subject    "Account statement"

  4 text item(s) hidden under dark boxes
  3 personal-data pattern(s) in the text layer
  3 personal field(s) in document metadata
  A black rectangle does not delete text. Fix: redact-verify flatten <in.pdf> <out.pdf>
```

```
$ redact-verify flatten leaked.pdf safe.pdf
Wrote safe.pdf (19313 bytes). Flat images only — no text layer, no metadata.

$ redact-verify check safe.pdf
PASS  safe.pdf
  1 page · 18.9 KB · text layer: 0 chars

  No text layer — the file is flat image data. Nothing to recover.
```

## Install the CLI

Requires Node.js 20 or newer. (The browser app needs no install at all — just
open the link above.)

```bash
git clone https://github.com/mrsingh111/redact-verify && cd redact-verify
npm install
npm link            # puts `redact-verify` on your PATH
# or run it without linking:
node bin/redact-verify.mjs check file.pdf
```

## Try it on a fake document

No PDF handy? Generate a 2-page specimen statement whose sensitive lines are
covered with black boxes, then watch the checker pull them back out:

```bash
npm run demo                                                  # writes out/demo-leak.pdf
node bin/redact-verify.mjs check out/demo-leak.pdf            # FAIL (exit 1)
node bin/redact-verify.mjs flatten out/demo-leak.pdf out/demo-safe.pdf
node bin/redact-verify.mjs check out/demo-safe.pdf            # PASS (exit 0)
```

All data in the specimen is invented (example.com email, `4111` test card,
invalid SSN range).

## Browser version

The page at <https://mrsingh111.github.io/redact-verify/> is the same check,
flatten and redact, built as a static site in `docs/`. Everything runs in the
tab: pdf.js reads the PDF, `<canvas>` rasterizes it, pdf-lib writes the result.
No backend, no fetch of your file, no analytics — you can confirm in DevTools
(or in the automated test, which asserts zero requests leave the page origin).

The browser app and the CLI share the extraction, pattern-scanning and verdict
logic in `src/`; only the PDF loading and canvas differ. The web preview shows
any page with ‹ › navigation and accepts drag-to-draw manual redaction boxes
(overlay canvas), which are mapped back to PDF points and burned into the
downloaded pages along with any `--auto` lines.

Motion on the page: the hero demo loops a black bar sliding off to reveal the
text still in the file (and has a manual toggle), aurora blobs drift behind the
content, a pointer spotlight follows the cursor on desktop, the info cards
animate in on scroll, and long jobs show a determinate progress bar. Everything
uses CSS `transform`/`opacity`, hover effects are gated to fine pointers, and
`prefers-reduced-motion` swaps movement for opacity-only fades.

```bash
npm run build:web     # bundles web/ + src/ into docs/ (esbuild), vendors pdf.js assets
npm run test:web      # drives real Chrome headless: check, downloads, CLI re-verify
```

## Usage

```
redact-verify check   <file.pdf> [--json]
redact-verify flatten <in.pdf> <out.pdf> [--scale 2]
redact-verify redact  <in.pdf> <out.pdf> [--auto] [--box x,y,w,h]... [--scale 2]
```

- **`check`** exits `1` when the file fails, `0` otherwise — usable in CI or a
  pre-send script. `--json` prints the full report as JSON.
- **`flatten`** is the safe fix for a box-style redaction: the page looks the
  same, but the text layer is gone. `--scale` sets rendering resolution
  (default `2` = 144 dpi; raise it for text you need to stay crisp).
- **`redact`** flattens and blackens lines that match personal-data patterns
  with `--auto`. `--box x,y,w,h` blackens extra areas in PDF points
  (origin bottom-left, y up); repeat it for more than one box.
  **`--auto` does not detect names or addresses** — review the output, or add
  boxes for anything else you need to hide.

## What `check` looks at

| Source | What it reports |
| --- | --- |
| Text under dark fills | Text items whose bounding box is ≥50% covered by a dark filled shape (`fill` / `eoFill` after `constructPath` or `rectangle`) **and** that were drawn in a dark colour themselves. White text on a dark header is visible, so it is not flagged. |
| Text layer | Emails, IBANs, SSNs, and runs of 9+ digits (phones, account/card numbers). |
| Form fields & annotations | Filled AcroForm field values and FreeText/Text annotation comments (checkbox states like `Off` are ignored), each scanned for PII patterns. |
| Metadata | `Author`, `Title`, `Subject`, `Keywords`, plus any metadata value matching a PII pattern. |

- **FAIL** — text is hidden under a dark box. That is a definite leak; exit code 1.
- **WARN** — no hidden text, but the text layer, form fields, annotations or
  metadata contain PII pattern matches (which may be legitimate on a public
  form) or identifying metadata.
- **PASS** — nothing flagged.

Pattern matches in *visible* text only warn on purpose: a public IRS form really
does print phone numbers and email addresses, and that is not a redaction leak.

## How it works

- [`pdfjs-dist`](https://github.com/mozilla/pdf.js) extracts text runs with
  their positions, and the operator list to reconstruct dark filled boxes
  (tracking the fill colour and transform stack per page) and the fill colour
  each text run was drawn in, so white-on-dark headings are not mistaken for
  hidden text.
- [`@napi-rs/canvas`](https://github.com/Brooooooklyn/canvas) renders pages to
  bitmaps for `flatten` / `redact`.
- [`pdf-lib`](https://github.com/Hopding/pdf-lib) writes the image-only PDF.

## Repo layout

```
bin/redact-verify.mjs     CLI entry point
src/extract.mjs           text items, dark boxes from the operator list (shared)
src/core.mjs              metadata findings + verdict (shared)
src/pii.mjs               personal-data pattern scanner (shared)
src/pdf.mjs               Node PDF loading
src/verify.mjs            check a PDF (Node)
src/report.mjs            terminal output
src/flatten.mjs           rasterize / auto-redact to image-only PDF
web/                      browser app source (app.mjs, index.html, styles.css)
scripts/build-web.mjs     esbuild bundle -> docs/
docs/                     built static site + demo images (served by GitHub Pages)
fixtures/                 generated test PDFs
examples/                 make-demo.mjs (fake leaky PDF), make-demo-image.mjs
test/run.mjs              CLI test suite (node --test)
test/web-e2e.mjs          browser end-to-end test (Playwright + system Chrome)
```

## Tests

```bash
npm run fixtures      # regenerate the six sample PDFs
npm test              # 12 tests: verdicts, CLI exit codes, pixel checks
npm run test:web      # browser E2E in Chrome (or set CHROME_PATH)
```

The browser test clicks the "Try a sample PDF" button, uploads a leaky PDF and
asserts the FAIL report names the hidden text and all 10 rows are visible,
downloads the flattened file and checks it with the CLI (PASS, 0 chars), checks
white text on a dark header passes, does the same for `redact` on visible PII,
uploads a form-field fixture and expects the AcroForm values listed, draws a
manual box on the preview (undo + redraw), flattens and verifies the dragged
region is 100% black in the download, feeds a non-PDF to check the error state,
verifies the hero reveal toggle and scroll-reveal cards, reduced-motion
animations (fade-only, no aurora/spotlight) and mobile overflow, and fails if
any request leaves the page origin.

The fixtures are generated in code (`fixtures/make-fixtures.mjs`) so every
case is reproducible:

| Fixture | What it is | Expected verdict |
| --- | --- | --- |
| `leaky.pdf` | sensitive text with black rectangles painted over it | FAIL |
| `clean.pdf` | black boxes painted over nothing | PASS |
| `metadata.pdf` | no body text, author/title still set | WARN |
| `exposed.pdf` | sensitive text visible, no boxes | WARN (pattern matches) |
| `banner.pdf` | white text on a dark blue header (visible design) | PASS |
| `fields.pdf` | clean page text, AcroForm values carry email + phone | WARN (fields listed) |

The tests render PDFs to pixels and assert that flattening leaves the page
looking the same, that `redact --auto` actually turns the email line black,
and that the text layer is gone afterwards.

### Tested against real documents

Three real-world PDFs were run through the CLI and the browser app (they are
not committed to the repo):

| Document | `check` | Notes |
| --- | --- | --- |
| IRS Form W-9, Rev. March 2024 (6 pages, fillable, 137 KB) | WARN | No false "hidden text" on its white-on-dark Part I/II headers; the five pattern matches are public IRS phone numbers and email addresses. Flatten → PASS, 0 chars, 6 pages in 2.0 s. |
| NIST AI RMF 1.0 (48 pages, 1.9 MB) | WARN | White cover text over the dark cover was not flagged; one public email. Flatten → PASS, 48 pages in 10.5 s. |
| W3C `dummy.pdf` (1 page) | WARN | Only an Author metadata field. |

Flattened real pages were re-rendered and compared by eye and by pixel diff:
they look like the originals (dense W-9 text, headers, checkboxes intact).

![the web app checking the real IRS W-9](docs/real-w9.png)

## Limitations (read these before trusting it with a real document)

- **Names and addresses are not auto-detected.** The pattern scanner is
  intentionally narrow so it does not scream at every invoice total. Use
  `--box` for anything it misses.
- **Rasterized PDFs can still be OCR'd.** `flatten` removes the text layer; a
  determined reader with OCR can read what is visibly readable. It does not
  hide text that was never covered.
- **Only dark filled shapes count as boxes.** A colored highlight, a white
  box on a dark page, or an image pasted over text is not flagged as a box
  (the underlying text is still reported under "personal-data patterns" if it
  matches one, and always shows up in `--json` text output).
- **Pattern matches are not verdicts.** A phone number or email printed on
  purpose (a public form, a letterhead) warns like any other match; read the
  report before treating a WARN as a leak.
- **Not every hidden text surface is inspected.** Form field values and
  FreeText/Text annotation comments are reported; link targets, annotation
  appearance streams, PDF attachments/embedded files, XFA data and JavaScript
  are not. Flattening drops all of them along with the text layer.
- **Images are not OCR'd.** Scanned pages with visible PII in the pixels are
  reported as PASS with 0 chars — that is the expected result for `flatten`
  output, but check scanned documents by eye.
- **Rotated pages** may shift box coordinates; the text-under-box check is
  most reliable on upright pages.

## Contributing

Issues and pull requests are welcome — especially other ways PDFs leak text
(annotations, form fields, XMP metadata, incremental updates) with a small
fixture that reproduces it. Run `npm test` before opening a PR.

## License

MIT © Sewak Singh
