"use client";

import { useState } from "react";
import { signInAuth } from "@/lib/sign-in-client";
import { signInWithPassword } from "@/app/sign-in/password";
import Button from "@/components/ui/Button";

const FIELD = "well tap h-[52px] w-full rounded-[16px] bg-transparent px-4 text-body-sm font-normal text-charcoal outline-none placeholder:text-muted";

export function PasswordSignInForm({ email, setEmail, onSignedIn, onUseLink }: {
  email: string; setEmail: (value: string) => void; onSignedIn: () => void; onUseLink: () => void;
}) {
  const [password, setPassword] = useState("");
  const [stage, setStage] = useState<"idle" | "checking" | "error">("idle");
  const [message, setMessage] = useState("");
  const errProps = stage === "error" ? { "aria-invalid": true as const, "aria-describedby": "password-sign-in-error" } : {};

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setStage("checking");
    const error = await signInWithPassword(signInAuth(), email, password);
    if (error) { setStage("error"); setMessage(error); return; }
    onSignedIn();
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3.5">
      <label htmlFor="email" className="pl-1.5 text-tiny text-graphite">Email</label>
      <input id="email" type="email" inputMode="email" autoComplete="username" required {...errProps}
        value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" className={FIELD} />
      <label htmlFor="password" className="pl-1.5 text-tiny text-graphite">Password</label>
      <input id="password" type="password" autoComplete="current-password" required {...errProps}
        value={password} onChange={(e) => setPassword(e.target.value)} className={FIELD} />
      <Button type="submit" variant="primary" size="lg" block status={stage === "checking" ? "pending" : undefined}>Sign in</Button>
      {stage === "error" && <p id="password-sign-in-error" role="alert" className="text-tiny text-alert">{message}</p>}
      <Button variant="ghost" size="sm" className="self-center" onClick={onUseLink}>Back to the email link</Button>
    </form>
  );
}
