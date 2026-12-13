import { Icon } from "./Kit";

/** All totals come from the same optimistic rows as the shopping checklist. */
export default function CartProgress({ total, done }: { total: number; done: number }) {
  if (!total) return null;
  const remaining = total - done;
  return <div className="cart-progress" data-full={remaining === 0}>
    <div className="cart-stamp"><Icon name={remaining ? "foods" : "check"} size={20} /></div>
    <div className="min-w-0 flex-1">
      <small>JADOS / {remaining ? "Shopping" : "In cart"}</small>
      <strong>{remaining ? `${remaining} left` : "All picked up"}</strong>
    </div>
    <svg className="cart-ring" viewBox="0 0 72 72" role="img" aria-label={`${done} of ${total} items collected`}>
      <circle cx="36" cy="36" r="31" pathLength="100" />
      <circle cx="36" cy="36" r="31" pathLength="100" strokeDasharray="100"
        strokeDashoffset={100 - done / total * 100} transform="rotate(-90 36 36)" />
      <text x="36" y="41" textAnchor="middle">{Math.floor(done * 100 / total)}%</text>
    </svg>
  </div>;
}
