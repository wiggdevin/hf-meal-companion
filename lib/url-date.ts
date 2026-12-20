const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export function parseUrlDate(value: string | null | undefined): string | null {
  if (!value || !ISO_DATE.test(value)) return null;
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) return null;
  return value;
}
export function viewedDateFromSearch(search: string, today: string): string {
  return parseUrlDate(new URLSearchParams(search).get("d")) ?? today;
}
