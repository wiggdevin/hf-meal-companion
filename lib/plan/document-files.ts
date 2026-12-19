/** File checks and PDF byte inspection for Plan-panel document uploads. Pure. */
export const MAX_IMAGE_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_PDF_BYTES = 3 * 1024 * 1024; // 3 MB raw fits Vercel's 4.5 MB body cap after base64.
export const MAX_TEXT_FILE_BYTES = 256 * 1024;
export const MAX_DOCUMENT_TEXT = 30_000;
export const MAX_DOCUMENT_PAGES = 10;
export const DOCUMENT_ACCEPT = "image/*,application/pdf,.pdf,text/plain,.txt,text/csv,.csv";
export const UNSUPPORTED_FILE = "I can read a photo, a PDF, or a .txt or .csv file. Save a Word file as PDF first.";
export const TOO_MANY_PAGES = `That PDF has more than ${MAX_DOCUMENT_PAGES} pages. Send just the pages with the plan.`;

type DocumentFileKind = "image" | "pdf" | "text";
type DocumentFileCheck = { ok: true; kind: DocumentFileKind } | { ok: false; message: string };

export function checkDocumentFile(file: { name: string; type: string; size: number }): DocumentFileCheck {
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  const kind: DocumentFileKind | null = type.startsWith("image/") ? "image"
    : type === "application/pdf" || name.endsWith(".pdf") ? "pdf"
    : type === "text/plain" || type === "text/csv" || /\.(txt|csv)$/.test(name) ? "text" : null;
  if (!kind) return { ok: false, message: UNSUPPORTED_FILE };
  if (file.size === 0) return { ok: false, message: "That file is empty." };
  const max = kind === "image" ? MAX_IMAGE_FILE_BYTES : kind === "pdf" ? MAX_PDF_BYTES : MAX_TEXT_FILE_BYTES;
  if (file.size > max) {
    return {
      ok: false,
      message: kind === "text" ? "That text file is too long. Keep it under 256 KB."
        : `That ${kind === "pdf" ? "PDF" : "photo"} is over ${Math.round(max / (1024 * 1024))} MB. Try a smaller one.`,
    };
  }
  return { ok: true, kind };
}

export function sniffBytes(bytes: Uint8Array): "image/jpeg" | "image/png" | "application/pdf" | null {
  const starts = (sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (starts([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  return starts([0x25, 0x50, 0x44, 0x46, 0x2d]) ? "application/pdf" : null;
}

export function pdfPageCount(bytes: Uint8Array): number | null {
  const text = new TextDecoder("latin1").decode(bytes);
  const pages = text.match(/\/Type\s*\/Page(?![A-Za-z])/g)?.length ?? 0;
  if (pages > 0) return pages;
  const counts = [...text.matchAll(/\/Count\s+(\d{1,6})/g)].map((m) => Number(m[1]));
  return counts.length ? Math.max(...counts) : null;
}
