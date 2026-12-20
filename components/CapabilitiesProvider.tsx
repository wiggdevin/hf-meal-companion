"use client";

import { createContext, useContext } from "react";
import type { AppCapabilities } from "@/lib/capabilities";

const CapabilitiesContext = createContext<AppCapabilities>({ coach: false, scan: false, captureMethods: [] });
export const useCapabilities = (): AppCapabilities => useContext(CapabilitiesContext);
export function CapabilitiesProvider({ value, children }: { value: AppCapabilities; children: React.ReactNode }) {
  return <CapabilitiesContext value={value}>{children}</CapabilitiesContext>;
}
