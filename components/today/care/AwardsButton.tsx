"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence } from "motion/react";
import Button from "@/components/ui/Button";
import { lazySheet } from "@/components/ui/lazy-sheet";

const AwardsSheet = lazySheet(() => import("@/components/today/care/AwardsSheet"), "Awards");

/** Opens the list of awards. Its code and its data load on the tap; the sheet stands outside the folding panel of the companion. */
export default function AwardsButton() {
  const [open, setOpen] = useState(false);
  return <>
    <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>Awards</Button>
    {typeof document !== "undefined"
      && createPortal(<AnimatePresence>{open && <AwardsSheet onClose={() => setOpen(false)} />}</AnimatePresence>, document.body)}
  </>;
}
