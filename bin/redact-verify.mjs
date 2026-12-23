#!/usr/bin/env node
// redact-verify — does your "redacted" PDF still leak the text under the black boxes?
import { readFileSync, writeFileSync } from "node:fs";
import { verifyPdf } from "../src/verify.mjs";
import { renderReport } from "../src/report.mjs";
import { parseBoxList, rasterizePdf } from "../src/flatten.mjs";

const HELP = `redact-verify — check whether a "redacted" PDF still leaks its text

Usage:
  redact-verify check   <file.pdf> [--json]
  redact-verify flatten <in.pdf> <out.pdf> [--scale 2]
  redact-verify redact  <in.pdf> <out.pdf> [--auto] [--box x,y,w,h]... [--scale 2]

Commands:
  check     Audit a PDF: text still under dark boxes, personal-data patterns
            (emails, card/account numbers, phones, IBANs, SSNs), metadata.
            Exit code 1 on FAIL.
  flatten   Rewrite the PDF as page images: visually identical, text layer gone,
            metadata gone. The safe fix for box-style redaction.
  redact    flatten + black out lines that contain personal-data patterns
            (--auto) and/or boxes you give in PDF points from the bottom-left
            (--box x,y,w,h). Repeat --box for more than one.

Options:
  --scale <n>   Rendering resolution for flatten/redact (default 2).
  --json        Machine-readable report for check.
  -h, --help    Show this help.
`;

function parseArgs(argv) {
  const args = { _: [], boxes: [], scale: 2, json: false, auto: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") args.json = true;
    else if (a === "--auto") args.auto = true;
    else if (a === "--scale") args.scale = Number(argv[++i] ?? 2);
    else if (a === "--box") args.boxes.push(argv[++i]);
    else if (a === "-h" || a === "--help") args.help = true;
    else args._.push(a);
  }
  if (!Number.isFinite(args.scale) || args.scale <= 0) args.scale = 2;
  return args;
}

async function main() {
  const argv = process.argv.slice(2);
  const args = parseArgs(argv);
  const cmd = args._[0];

  if (args.help || !cmd) {
    process.stdout.write(HELP);
    process.exit(args.help ? 0 : 2);
  }

  if (cmd === "check") {
    const file = args._[1];
    if (!file) {
      console.error("check needs a file: redact-verify check <file.pdf>");
      process.exit(2);
    }
    let bytes;
    try {
      bytes = readFileSync(file);
    } catch (e) {
      console.error(`Cannot read ${file}: ${e.message}`);
      process.exit(2);
    }
    const report = await verifyPdf(bytes, { fileName: file });
    if (args.json) process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    else process.stdout.write(renderReport(report) + "\n");
    process.exit(report.verdict === "FAIL" ? 1 : 0);
  }

  if (cmd === "flatten" || cmd === "redact") {
    const [, input, output] = args._;
    if (!input || !output) {
      console.error(`${cmd} needs input and output: redact-verify ${cmd} <in.pdf> <out.pdf>`);
      process.exit(2);
    }
    const bytes = readFileSync(input);
    const { bytes: outBytes, redacted } = await rasterizePdf(bytes, {
      scale: args.scale,
      boxes: parseBoxList(args.boxes),
      auto: cmd === "redact" && args.auto,
    });
    writeFileSync(output, outBytes);
    console.log(
      `Wrote ${output} (${outBytes.length} bytes). ` +
        `Flat images only — no text layer, no metadata.` +
        (redacted.length ? `\nBlacked out ${redacted.length} line(s):\n` + redacted.map((r) => `  page ${r.page}  ${JSON.stringify(r.text)}`).join("\n") : ""),
    );
    if (args.auto) {
      console.log(
        "Note: --auto matches emails, IBANs, SSNs, phones and long numbers only. " +
          "Names and addresses are not detected — open the output and check, or add --box for those.",
      );
    }
    return;
  }

  console.error(`Unknown command "${cmd}". Run: redact-verify --help`);
  process.exit(2);
}

main().catch((err) => {
  console.error("error:", err?.message || err);
  process.exit(2);
});
