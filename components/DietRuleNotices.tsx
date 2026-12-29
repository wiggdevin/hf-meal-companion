"use client";

import { useEffect, useState } from "react";
import Notice from "@/components/ui/Notice";
import { loadDiet } from "@/lib/foods/diet-client";

/** Read only: there is no way to remove a rule this version cannot read, and its stored words are never shown. */
export function UnreadableRuleNotice() {
  return <Notice tone="attention" title="A saved food rule can’t be read">
    This version of the app can’t read it, so foods stay “not verified” for now. Updating the app may fix it.
  </Notice>;
}

/** For a screen that does not read the saved rules itself. No answer (offline, no profile yet) shows nothing. */
export function SavedRuleNotice() {
  const [unreadable, setUnreadable] = useState(false);
  useEffect(() => {
    let active = true;
    void loadDiet().then((state) => { if (active) setUnreadable(state.unreadable === true); }).catch(() => {});
    return () => { active = false; };
  }, []);
  return unreadable ? <UnreadableRuleNotice /> : null;
}
