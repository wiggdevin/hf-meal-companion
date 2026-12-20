"use client";

import { useEffect } from "react";
import { mountAccountSync } from "@/lib/sync/account-sync";

export default function SyncBootstrap() {
  useEffect(() => mountAccountSync(), []);
  return null;
}
