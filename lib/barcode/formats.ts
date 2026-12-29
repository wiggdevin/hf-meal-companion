/** The barcode formats the app reads. On its own so the decoder worker bundles this list and nothing of the app (lib/barcode/worker.ts). */
export const SCAN_FORMATS = ["EAN-8", "UPC-A", "UPC-E", "EAN-13", "ITF", "Code128"] as const;
