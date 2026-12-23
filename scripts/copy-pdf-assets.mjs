// The PDF reader loads these while running: decoders for scanned pages (wasm) and
// tables for Indian and other non-Latin fonts (cmaps, standard_fonts).
import { cpSync } from "node:fs";

for (const dir of ["cmaps", "iccs", "standard_fonts", "wasm"]) {
  cpSync(`node_modules/pdfjs-dist/${dir}`, `public/pdfjs/${dir}`, { recursive: true });
}
