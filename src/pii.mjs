// Finds personal-data patterns in text. Deliberately narrow: high precision
// beats matching every name (names need judgement, numbers and emails don't).

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
const IBAN = /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,3})?\b/g;
const SSN = /\b\d{3}-\d{2}-\d{4}\b/g;
// A run of digits with optional spaces/dashes/dots: card, account, phone, ID.
const NUMBER_RUN = /(?<![\d.])\+?\d[\d ().\-]{6,}\d(?![\d.])/g;

function digitCount(s) {
  return (s.match(/\d/g) || []).length;
}

// Returns [{ type, value, index }] sorted by position, no overlaps.
export function scanText(text) {
  const taken = [];
  const out = [];
  const free = (i, j) => !taken.some(([a, b]) => i < b && j > a);
  const add = (type, value, index) => {
    out.push({ type, value: value.trim(), index });
    taken.push([index, index + value.length]);
  };

  for (const m of text.matchAll(EMAIL)) {
    if (free(m.index, m.index + m[0].length)) add("email", m[0], m.index);
  }
  for (const m of text.matchAll(IBAN)) {
    // Require at least 12 chars and some digits so ordinary words don't match.
    if (m[0].replace(/\s/g, "").length >= 12 && free(m.index, m.index + m[0].length)) {
      add("IBAN", m[0], m.index);
    }
  }
  for (const m of text.matchAll(SSN)) {
    if (free(m.index, m.index + m[0].length)) add("SSN", m[0], m.index);
  }
  for (const m of text.matchAll(NUMBER_RUN)) {
    const n = digitCount(m[0]);
    if (n < 9) continue;
    if (!free(m.index, m.index + m[0].length)) continue;
    const trimmed = m[0].replace(/[ ().-]+$/, "");
    add(n >= 13 ? "card/account number" : "phone/ID number", trimmed, m.index);
  }
  return out.sort((p, q) => p.index - q.index);
}
