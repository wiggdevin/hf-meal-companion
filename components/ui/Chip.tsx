import type { ButtonHTMLAttributes } from "react";

export default function Chip({ selected = false, className = "", children, ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { selected?: boolean }) {
  return <button type="button" aria-pressed={selected}
    className={`tap min-h-11 min-w-fit max-w-full flex-1 rounded-full px-3 text-caption font-normal ${selected ? "chip-on" : "chip-off"} ${className}`.trim()}
    {...rest}>{children}</button>;
}
