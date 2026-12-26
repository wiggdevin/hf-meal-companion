import Link from "next/link";
import type { ReactNode } from "react";
import Surface from "@/components/ui/Surface";
import { APP_NAME } from "@/lib/brand";

/**
 * Building blocks of the membership pages. All of them render on the server only, so their words and markup add
 * nothing to what the phone downloads. That is why they do not use the shared title and card components,
 * which are client code; the class names are the same.
 */
export const BODY = "m-0 text-body text-charcoal [text-wrap:pretty]";

export const BillingPage = ({ title, children }: { title: string; children: ReactNode }) =>
  <main className="page-safe-top mx-auto flex w-full max-w-md flex-col gap-4 px-4 pb-10">
    <header className="jados-title flex min-h-11 flex-col justify-end px-1">
      <p className="m-0 text-overline uppercase text-muted">{APP_NAME}</p>
      <h1 className="m-0 font-display text-heading font-bold leading-[34px] tracking-[-0.01em] text-charcoal">{title}</h1>
    </header>
    {children}
    <Link href="/" className="tap inline-flex min-h-11 min-w-11 items-center justify-center self-center rounded-full px-4
      text-caption font-medium text-link underline underline-offset-2">Back to {APP_NAME}</Link>
  </main>;

export const Section = ({ title, children }: { title: string; children: ReactNode }) =>
  <section><Surface className="card-md card-ivory flex flex-col gap-3">
    <h2 className="m-0 text-body font-semibold text-charcoal">{title}</h2>{children}</Surface></section>;
