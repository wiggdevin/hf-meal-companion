import type { ButtonHTMLAttributes } from "react";

/** One choice in a small set. The chosen one is filled with the selected colour of the card it sits on, light or dark. */
export default function PickButton({ on, className = "", children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { on: boolean }) {
  return <button type="button" className={`tap flex min-h-12 items-center rounded-2xl text-body font-semibold ${on ? "bg-selected text-on-selected" : "chip-idle"} ${className}`.trim()}
    {...rest}>{children}</button>;
}
