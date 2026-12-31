import type { ButtonHTMLAttributes } from "react";

/** As wide as its words, or wider to fill its row. `flex-1` counts from zero, and `.tap` then lets it stay at 44 px: the words of six in a
 *  row lay over each other instead of going to a second row. */
export default function Chip({ selected = false, className = "", children, ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { selected?: boolean }) {
  return <button type="button" aria-pressed={selected}
    className={`tap min-h-11 max-w-full flex-auto rounded-full px-3 text-caption font-normal ${selected ? "chip-on" : "chip-off"} ${className}`.trim()}
    {...rest}>{children}</button>;
}
