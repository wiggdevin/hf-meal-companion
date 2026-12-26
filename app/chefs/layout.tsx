"use client";
import type { ReactNode } from "react";
// The three chef pages share these. Loaded with their layout they ship once, not once per page.
import "@/components/chefs/page";
import "@/lib/chefs/client";
import "@/lib/chefs/labels";

export default function ChefsLayout({ children }: { children: ReactNode }) {
  return children;
}
