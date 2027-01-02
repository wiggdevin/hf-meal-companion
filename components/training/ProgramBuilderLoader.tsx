"use client";
import dynamic from "next/dynamic";

/** Loaded from one place so Train and Coach share one ProgramBuilder chunk. */
const ProgramBuilder = dynamic(() => import("@/components/training/ProgramBuilder"), {
  ssr: false,
  loading: () => <p role="status" className="m-0 text-caption text-muted">Loading program builder…</p>,
});
export default ProgramBuilder;
