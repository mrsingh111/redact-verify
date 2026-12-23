// Human-readable terminal report.
const C = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  cyan: "\x1b[36m",
  gray: "\x1b[90m",
};
const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const c = (color, s) => (useColor ? `${C[color]}${s}${C.reset}` : s);

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

const VERDICT_STYLE = {
  FAIL: ["red", "FAIL"],
  WARN: ["yellow", "WARN"],
  PASS: ["green", "PASS"],
};

export function renderReport(r) {
  const [color, label] = VERDICT_STYLE[r.verdict];
  const lines = [];
  lines.push(`${c(color, c("bold", label))}  ${c("bold", r.fileName)}`);
  lines.push(
    c(
      "gray",
      `  ${r.pageCount} page${r.pageCount > 1 ? "s" : ""} · ${formatBytes(r.bytes)} · ` +
        `text layer: ${r.totals.chars} chars`,
    ),
  );

  const hidden = r.pages.flatMap((p) => p.hidden.map((h) => ({ page: p.index, ...h })));
  if (hidden.length) {
    lines.push("");
    lines.push(c("red", `  TEXT HIDDEN UNDER DARK BOXES (${hidden.length})`));
    lines.push(c("gray", "  Still selectable / copy-pasteable from the file:"));
    for (const h of hidden) {
      lines.push(`  page ${h.page}  ${c("bold", JSON.stringify(h.str))}`);
    }
  }

  const pii = r.pages.flatMap((p) => p.pii.map((h) => ({ page: p.index, ...h })));
  if (pii.length) {
    lines.push("");
    lines.push(c(hidden.length ? "red" : "yellow", `  PERSONAL-DATA PATTERNS (${pii.length})`));
    lines.push(c("gray", "  In the text layer — review whether these should be shared:"));
    for (const h of pii) {
      lines.push(`  page ${h.page}  ${c("cyan", h.type.padEnd(20))} ${JSON.stringify(h.value)}`);
    }
  }

  const others = r.pages.flatMap((p) => (p.otherText || []).map((o) => ({ page: p.index, ...o })));
  if (others.length) {
    lines.push("");
    lines.push(c("yellow", `  FORM FIELDS & ANNOTATIONS (${others.length})`));
    lines.push(c("gray", "  Stored outside the page text layer — scanned for patterns:"));
    for (const o of others) {
      const flagged = o.pii.length ? c("yellow", `  [${o.pii.map((x) => x.type).join(", ")}]`) : "";
      lines.push(
        `  page ${o.page}  ${c("cyan", o.kind.padEnd(12))} ${o.name} = ${JSON.stringify(o.value)}${flagged}`,
      );
    }
  }

  if (r.metadata.personal.length) {
    lines.push("");
    lines.push(c("yellow", `  METADATA (${r.metadata.personal.length})`));
    for (const m of r.metadata.personal) {
      const note = m.source === "field" ? "" : c("gray", ` (${m.source})`);
      lines.push(`  ${c("bold", m.key.padEnd(10))} ${JSON.stringify(m.value)}${note}`);
    }
  }

  lines.push("");
  if (r.verdict === "PASS") {
    if (r.totals.chars === 0) {
      lines.push(c("green", "  No text layer — the file is flat image data. Nothing to recover."));
    } else {
      lines.push(
        c(
          "green",
          `  No text found under dark boxes and no personal-data patterns. ` +
            `${r.totals.chars} chars of ordinary text remain (review if that matters).`,
        ),
      );
    }
  } else if (r.verdict === "WARN") {
    for (const reason of r.reasons) lines.push(c("yellow", `  ${reason}`));
    lines.push(c("yellow", "  No text hidden under a dark box."));
    if (pii.length) {
      lines.push(
        c("gray", "  If those matches should not be shareable: redact-verify redact <in.pdf> <out.pdf> --auto"),
      );
    }
    if (r.metadata.personal.length || others.length) {
      lines.push(c("gray", "  Flattening drops metadata, form fields, annotations and the text layer: redact-verify flatten <in.pdf> <out.pdf>"));
    }
  } else {
    for (const reason of r.reasons) lines.push(c("red", `  ${reason}`));
    if (hidden.length) {
      lines.push(
        c(
          "gray",
          "  A black rectangle does not delete text. Fix: redact-verify flatten <in.pdf> <out.pdf>",
        ),
      );
    } else {
      lines.push(
        c(
          "gray",
          "  Fix: redact-verify redact <in.pdf> <out.pdf> --auto (black out pattern lines and flatten)",
        ),
      );
    }
  }
  return lines.join("\n");
}
