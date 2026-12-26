"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ActionProvider, Renderer, StateProvider, ValidationProvider, VisibilityProvider } from "@json-render/react";
import { registry } from "@/components/genui/registry";
import { GENUI_ACTION_NAMES, type GenUiAction, type GenUiSpec } from "@/lib/genui/spec";

/**
 * Draws a generated screen from its JSON (vercel-labs/json-render). Only the parts in components/genui/registry.tsx
 * can appear, and only the actions in lib/genui/spec.ts can leave it. `live` is false for an answer that is no longer
 * the last one: it can still be read, and what only made sense then is gone. `onAction` returns false when it did nothing.
 */
export default function GenUi({ spec, live = true, onAction }: {
  spec: GenUiSpec; live?: boolean; onAction: (action: GenUiAction) => boolean | void;
}) {
  const latest = useRef(onAction);
  useEffect(() => { latest.current = onAction; }, [onAction]);
  const [refused, setRefused] = useState(0);
  const [handlers] = useState(() => Object.fromEntries(GENUI_ACTION_NAMES.map((name) =>
    [name, (params: Record<string, unknown>) => {
      if (latest.current({ name, params } as GenUiAction) === false) setRefused((n) => n + 1);
    }])));
  const state = useMemo(() => ({ ...spec.state, live, refused }), [spec, live, refused]);
  // Not JSONUIProvider: that one also brings a confirm dialog of its own.
  return <div className="dash-answer"><StateProvider initialState={state}><VisibilityProvider><ValidationProvider>
    <ActionProvider handlers={handlers}><Renderer spec={spec} registry={registry} /></ActionProvider>
  </ValidationProvider></VisibilityProvider></StateProvider></div>;
}
