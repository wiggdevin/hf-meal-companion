"use client";
import { forwardRef, type InputHTMLAttributes } from "react";
import { CloseIcon } from "@/components/ui/CloseButton";
import { SearchIcon } from "@/components/ui/icons";

type SearchFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "value" | "size" | "type"> & {
  value: string; onValueChange: (value: string) => void; label: string; size?: "md" | "lg"; onClear?: () => void; className?: string;
};
export default forwardRef<HTMLInputElement, SearchFieldProps>(function SearchField(
  { value, onValueChange, label, size = "md", onClear, className = "", placeholder, ...rest }, ref,
) {
  return <div className={`field field-search ${size === "lg" ? "field-lg" : ""} ${className}`.trim()} data-tier="lookup">
    <span className="field-glyph"><SearchIcon /></span>
    <input ref={ref} type="search" enterKeyHint="search" autoComplete="off" spellCheck={false} aria-label={label}
      placeholder={placeholder ?? label} value={value} onChange={(e) => onValueChange(e.target.value)} className="field-input" {...rest} />
    {value.length > 0 && <button type="button" className="field-clear" aria-label={`Clear ${label.toLowerCase()}`}
      onMouseDown={(e) => e.preventDefault()} onClick={() => { onValueChange(""); onClear?.(); }}><CloseIcon /></button>}
  </div>;
});
