// Builds the static browser app into docs/ (served by GitHub Pages).
// Usage: npm run build:web
import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const docs = join(root, "docs");
const pdfjs = join(root, "node_modules", "pdfjs-dist");
mkdirSync(docs, { recursive: true });

// 1. bundle the app (pdf.js + pdf-lib + our shared src/ modules)
const result = await build({
  entryPoints: [join(root, "web", "app.mjs")],
  outfile: join(docs, "app.js"),
  bundle: true,
  minify: true,
  format: "esm",
  target: "es2022",
  logLevel: "info",
  metafile: true,
});

// 2. static files
for (const f of ["index.html", "styles.css"]) {
  writeFileSync(join(docs, f), readFileSync(join(root, "web", f)));
}
// the "Try a sample PDF" button loads this same-origin specimen
writeFileSync(join(docs, "sample-leaky.pdf"), readFileSync(join(root, "fixtures", "leaky.pdf")));

// 3. pdf.js runtime assets (worker, fonts, cmaps, wasm decoders)
writeFileSync(join(docs, "pdf.worker.min.mjs"), readFileSync(join(pdfjs, "build", "pdf.worker.min.mjs")));
for (const dir of ["standard_fonts", "cmaps", "wasm"]) {
  const src = join(pdfjs, dir);
  if (!existsSync(src)) continue;
  const dest = join(docs, dir);
  rmSync(dest, { recursive: true, force: true });
  cpSync(src, dest, { recursive: true });
}

function totalSize(p) {
  const st = statSync(p);
  if (!st.isDirectory()) return st.size;
  return readdirSync(p).reduce((n, f) => n + totalSize(join(p, f)), 0);
}
const size = (p) => (totalSize(p) / 1024).toFixed(0) + " KB";
console.log("built docs/:");
for (const f of ["index.html", "styles.css", "app.js", "pdf.worker.min.mjs"]) {
  console.log(`  ${f.padEnd(22)} ${size(join(docs, f))}`);
}
for (const dir of ["standard_fonts", "cmaps", "wasm"]) {
  const p = join(docs, dir);
  if (existsSync(p)) console.log(`  ${(dir + "/").padEnd(22)} ${size(p)} dir`);
}
