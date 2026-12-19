const SKIP = new Set(["SCRIPT", "STYLE", "LINK", "TEMPLATE", "NOSCRIPT"]);

/** Marks everything outside `keep` inert and returns a cleanup that restores only what it added. */
export function inertOutside(keep: readonly (Element | null | undefined)[], root: Element = document.body): () => void {
  const kept = keep.filter((el): el is Element => Boolean(el));
  const changed: Element[] = [];
  const visit = (parent: Element) => {
    for (const child of Array.from(parent.children)) {
      if (SKIP.has(child.tagName) || kept.includes(child)) continue;
      if (kept.some((el) => child.contains(el))) { visit(child); continue; }
      if (!child.hasAttribute("inert")) { child.setAttribute("inert", ""); changed.push(child); }
    }
  };
  if (kept.length) visit(root);
  return () => { for (const el of changed) el.removeAttribute("inert"); };
}
