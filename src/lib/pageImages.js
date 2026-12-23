// Turns uploaded files into one JPEG per page, on the parent's own device.

export const MAX_PAGES = 60;
const LONGEST_SIDE = 1800; // big enough to read small speech bubbles
const MAX_BYTES = 900_000; // the storage bucket refuses anything over 1 MB

const toJpeg = (canvas, quality) =>
  new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Could not read this picture."))), "image/jpeg", quality)
  );

function drawPage(width, height, draw) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width);
  canvas.height = Math.round(height);
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff"; // JPEG has no transparency
  context.fillRect(0, 0, canvas.width, canvas.height);
  return Promise.resolve(draw(context, canvas)).then(() => canvas);
}

async function compress(canvas) {
  for (const quality of [0.85, 0.7, 0.55]) {
    const blob = await toJpeg(canvas, quality);
    if (blob.size <= MAX_BYTES) return blob;
  }
  const smaller = await drawPage(canvas.width * 0.7, canvas.height * 0.7, (context, target) =>
    context.drawImage(canvas, 0, 0, target.width, target.height)
  );
  return compress(smaller);
}

async function imageToPage(file) {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error(`"${file.name}" could not be opened. Use JPG, PNG or PDF.`);
  });
  const scale = Math.min(1, LONGEST_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = await drawPage(bitmap.width * scale, bitmap.height * scale, (context, target) =>
    context.drawImage(bitmap, 0, 0, target.width, target.height)
  );
  bitmap.close();
  return compress(canvas);
}

async function openPdf(file) {
  // Loaded only when needed, because the PDF reader is large. The legacy build
  // also runs on older phones.
  const [pdfjs, worker] = await Promise.all([
    import("pdfjs-dist/legacy/build/pdf.mjs"),
    import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url"),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({
    data: await file.arrayBuffer(),
    cMapUrl: "/pdfjs/cmaps/",
    iccUrl: "/pdfjs/iccs/",
    standardFontDataUrl: "/pdfjs/standard_fonts/",
    wasmUrl: "/pdfjs/wasm/",
  });
  return task.promise.catch((error) => {
    throw new Error(
      error?.name === "PasswordException"
        ? `"${file.name}" is locked with a password.`
        : `"${file.name}" could not be opened. It may be damaged.`
    );
  });
}

async function pdfPageToJpeg(pdf, number) {
  const page = await pdf.getPage(number);
  const size = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: LONGEST_SIDE / Math.max(size.width, size.height) });
  const canvas = await drawPage(viewport.width, viewport.height, (context, target) =>
    page.render({ canvas: target, canvasContext: context, viewport }).promise
  );
  page.cleanup();
  return compress(canvas);
}

/**
 * Opens the files and returns { count, getPage }. getPage(n) makes the JPEG for
 * page n (from 1) only when asked, so a long book never sits in memory at once.
 */
export async function openPages(files) {
  const pages = [];
  for (const file of files) {
    if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
      const pdf = await openPdf(file);
      for (let n = 1; n <= pdf.numPages; n += 1) pages.push(() => pdfPageToJpeg(pdf, n));
    } else {
      pages.push(() => imageToPage(file));
    }
  }
  if (!pages.length) throw new Error("Choose a PDF or some pictures first.");
  if (pages.length > MAX_PAGES) {
    throw new Error(`This has ${pages.length} pages. A book can have up to ${MAX_PAGES}.`);
  }
  return { count: pages.length, getPage: (n) => pages[n - 1]() };
}
