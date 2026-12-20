"use client";

import { useEffect } from "react";
import { installClientErrorHandlers } from "@/lib/client-error-reporter";

export default function ClientErrorHook() {
  useEffect(() => { installClientErrorHandlers(); }, []);
  return null;
}
