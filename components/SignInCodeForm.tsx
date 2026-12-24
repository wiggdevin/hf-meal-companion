"use client";

import { useState } from "react";
import { isValidCode, normalizeCode, toCodeInput } from "@/app/sign-in/code";
import Button from "@/components/ui/Button";

export function SignInCodeForm({ onVerify, startOpen = false }: { onVerify: (code: string) => Promise<string | null>; startOpen?: boolean }) {
  const [stage, setStage] = useState<"collapsed" | "entering" | "checking" | "error">(startOpen ? "entering" : "collapsed");
  const [code, setCode] = useState("");
  const [message, setMessage] = useState("");
  if (stage === "collapsed") return <Button variant="tertiary" block onClick={() => setStage("entering")}>Use the code instead</Button>;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const clean = normalizeCode(code);
    if (!isValidCode(clean)) { setStage("error"); setMessage("Enter the code from the email."); return; }
    setStage("checking");
    const error = await onVerify(clean);
    if (error) { setStage("error"); setMessage(error); }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3.5">
      <label htmlFor="otp" className="pl-1.5 text-tiny text-graphite">Code from the email</label>
      <input id="otp" type="text" inputMode="numeric" autoComplete="one-time-code" autoFocus={!startOpen}
        aria-invalid={stage === "error" || undefined} aria-describedby={stage === "error" ? "sign-in-code-error" : undefined}
        value={code} onChange={(e) => setCode(toCodeInput(e.target.value))} placeholder="12345678"
        className="well tap h-[52px] w-full rounded-[16px] bg-transparent px-4 text-body-sm font-normal text-charcoal outline-none placeholder:text-muted" />
      <Button type="submit" variant="primary" size="lg" block status={stage === "checking" ? "pending" : undefined}>Use the code</Button>
      {stage === "error" && <p id="sign-in-code-error" role="alert" className="text-tiny text-alert">{message}</p>}
    </form>
  );
}
