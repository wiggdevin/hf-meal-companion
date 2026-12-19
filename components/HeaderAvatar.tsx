"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { browserClient } from "@/lib/supabase/client";

export default function HeaderAvatar() {
  const [initial, setInitial] = useState("H");
  useEffect(() => {
    let live = true;
    void Promise.resolve().then(() => browserClient().auth.getSession()).then(({ data }) => {
      const first = data.session?.user.email?.trim().charAt(0);
      if (live && first) setInitial(first.toUpperCase());
    }, () => {});
    return () => { live = false; };
  }, []);
  return (
    <Link href="/settings" aria-label="Profile" className="tap inline-flex size-11 shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
      <span className="pill inline-flex">
        <span className="pill-in grid size-10 place-items-center rounded-full text-body-sm font-medium text-charcoal">{initial}</span>
      </span>
    </Link>
  );
}
