/** Account-scoped paginated CSV export download via `accountFetch`. */
import { accountFetch, accountText, type AccountHandle } from "@/lib/device/account";
export type ExportKind = "meals" | "progress";
export type DownloadDeps = {
  fetchImpl?: typeof fetch;
  createObjectURL?: (blob: Blob) => string;
  revokeObjectURL?: (url: string) => void;
};
type CsvPage = { lines: string[]; notices: string[]; next: string | null };
const NEXT_CURSOR_HEADER = "x-export-next-cursor";
const NOTICE_LINES_HEADER = "x-export-notice-lines";
export const MAX_EXPORT_PAGES = 8;
export function exportHref(kind: ExportKind, from: string, to: string): string {
  const params = new URLSearchParams({ kind, format: "csv" });
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  return `/api/export?${params.toString()}`;
}
export function joinCsvPages(pages: readonly CsvPage[]): string {
  const lines: string[] = [];
  const notices = new Set<string>();
  pages.forEach((page, i) => {
    lines.push(...(i === 0 ? page.lines : page.lines.slice(1)));
    const kept = page.next && i < pages.length - 1 ? page.notices.slice(0, -1) : page.notices;
    for (const notice of kept) notices.add(notice);
  });
  return `${[...lines, ...notices].join("\r\n")}\r\n`;
}
async function fetchCsvPage(h: AccountHandle, href: string, deps: DownloadDeps): Promise<CsvPage> {
  const res = await accountFetch(h, href, {}, { fetchImpl: deps.fetchImpl });
  if (!res.ok) throw new Error(`export failed with ${res.status}`);
  const lines = (await accountText(h, res)).split("\r\n");
  if (lines.at(-1) === "") lines.pop();
  const count = Math.min(Math.max(0, Number(res.headers.get(NOTICE_LINES_HEADER) ?? 0)), Math.max(0, lines.length - 1));
  return { lines: lines.slice(0, lines.length - count), notices: lines.slice(lines.length - count), next: res.headers.get(NEXT_CURSOR_HEADER) };
}
export async function downloadExport(
  h: AccountHandle, kind: ExportKind, from: string, to: string, deps: DownloadDeps = {},
): Promise<void> {
  const first = exportHref(kind, from, to);
  const pages = [await fetchCsvPage(h, first, deps)];
  while (pages.at(-1)!.next && pages.length < MAX_EXPORT_PAGES) {
    pages.push(await fetchCsvPage(h, `${first}&${new URLSearchParams({ cursor: pages.at(-1)!.next! })}`, deps));
  }
  const blob = new Blob([joinCsvPages(pages)], { type: "text/csv;charset=utf-8" });
  const url = (deps.createObjectURL ?? URL.createObjectURL)(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = `${kind}-${from || "all"}-${to || "all"}.csv`;
    document.body.append(link);
    link.click();
    link.remove();
  } finally { (deps.revokeObjectURL ?? URL.revokeObjectURL)(url); }
}
