"use client";
import dynamic from "next/dynamic";

/** The sheet that connects Oura and Apple Health. Three screens open it. It is loaded from this one place, which comes with the layout, so the app holds it once. */
const HealthSources = dynamic(() => import("@/components/HealthSourcesSheet"), { ssr: false });
export default HealthSources;
