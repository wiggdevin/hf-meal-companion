const base = (size: number, sw: number) => ({
  width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
  strokeWidth: sw, strokeLinecap: "round" as const, "aria-hidden": true as const,
});
export const SearchIcon = ({ size = 18 }: { size?: number }) =>
  <svg {...base(size, 1.8)}><circle cx="11" cy="11" r="6" /><path d="m16 16 4 4" /></svg>;
export const CameraIcon = ({ size = 22 }: { size?: number }) =>
  <svg {...base(size, 1.7)} strokeLinejoin="round">
    <path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2.2l1.3-2h6l1.3 2h2.2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5Z" />
    <circle cx="12" cy="13" r="3.5" />
  </svg>;
export const PaperclipIcon = ({ size = 22 }: { size?: number }) =>
  <svg {...base(size, 1.7)} strokeLinejoin="round">
    <path d="m20 11.5-7.6 7.6a5 5 0 0 1-7.1-7.1l8-8a3.4 3.4 0 0 1 4.8 4.8l-8 8a1.7 1.7 0 0 1-2.4-2.4l7.4-7.4" />
  </svg>;
export const ChevronIcon = ({ direction = "down", size = 14 }: { direction?: "up" | "down"; size?: number }) =>
  <svg {...base(size, 1.8)} strokeLinejoin="round"><path d={direction === "up" ? "m6 15 6-6 6 6" : "m6 9 6 6 6-6"} /></svg>;
export const PlusIcon = ({ size = 16 }: { size?: number }) =>
  <svg {...base(size, 1.8)}><path d="M12 5v14M5 12h14" /></svg>;
