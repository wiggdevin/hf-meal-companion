// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { renderToStaticMarkup as ssr } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import Surface from "@/components/ui/Surface";
import Button from "@/components/ui/Button";
import Field from "@/components/ui/Field";
import Chip from "@/components/ui/Chip";
import ListRow from "@/components/ui/ListRow";
import EmptyState from "@/components/ui/EmptyState";
import Toast from "@/components/ui/Toast";
import Segmented from "@/components/ui/Segmented";
import AiLabel from "@/components/ui/AiLabel";
import DietaryTextHint from "@/components/ui/DietaryTextHint";
import RuleMark from "@/components/ui/RuleMark";
import { BY_APP, byJev, byModel } from "@/lib/provenance";
import { attr, clickBtn, qRole, role } from "@/tests/helpers/coloc/components/ui/_test-helpers";

afterEach(cleanup);

describe("ui primitives", () => {
  it("renders expected token classes and markup for core primitives, AiLabel, DietaryTextHint, and RuleMark", () => {
    for (const [node, needles] of [
      [<Surface key="c"><p>hi</p></Surface>, ['class="shell', 'class="surface', "<p>hi</p>"]],
      [<Surface key="p" variant="panel">x</Surface>, ["olive-panel"]],
      [<Surface key="s" variant="sheet">x</Surface>, ["sheet-surface"]],
      [<Button key="bp" variant="primary">Go</Button>, ["btn-primary", "btn-md", 'type="button"']],
      [<Button key="bd">Go</Button>, ["btn-secondary"]], [<Button key="bo" variant="outline">Go</Button>, ["btn-secondary"]],
      [<Button key="bq" variant="quiet">Go</Button>, ["btn-tertiary"]], [<Button key="bg" variant="ghost">Go</Button>, ["btn-ghost"]],
      [<Button key="br" variant="danger">Go</Button>, ["btn-danger"]], [<Button key="bl" size="lg">Go</Button>, ["btn-lg"]],
      [<Button key="bi" variant="icon" aria-label="Send">*</Button>, ["btn-circle"]],
      [<Button key="bs" size="sm">Go</Button>, ["btn-sm"]],
      [<Button key="pnd" status="pending">Save</Button>, ['data-status="pending"', 'aria-busy="true"', "btn-dots"]],
      [<Button key="err" data-feedback-state="failed" errorLabel="Try again">Send</Button>, ['data-status="error"']],
      [<Button key="ok" status="success" confirmLabel="Saved">Save</Button>, ['data-status="success"', "btn-confirm"]],
      [<Chip key="on" selected onClick={() => {}}>lb</Chip>, ['aria-pressed="true"', "chip-on"]],
      [<Chip key="off" onClick={() => {}}>kg</Chip>, ['aria-pressed="false"', "flex-auto"]],
      [<Field key="f" id="w" label="Pounds" hint="Whole numbers" error="Too low" inputMode="numeric" />,
        ['for="w"', ">Pounds<", 'id="w"', "well", "Whole numbers", 'aria-invalid="true"', "Too low"]],
      [<ListRow key="lr" title="Chicken" meta="165 kcal" trailing={<span>→</span>} onClick={() => {}} />,
        ["<button", "list-row", "Chicken", "165 kcal", "→"]],
      [<EmptyState key="es" title="No health data yet" body="Connect a source." action={<Button>Connect</Button>} />,
        ["shell", "No health data yet", "Connect a source.", "Connect"]],
      [<Toast key="t">Saved</Toast>, ['role="status"', "toast", "Saved"]],
      [<Segmented key="sg" label="Unit" panel="p" value="lb" onChange={() => {}}
        options={[{ value: "lb", label: "lb" }, { value: "kg", label: "kg" }]} />, ['role="tablist"']],
    ] as Array<[React.ReactElement, string[]]>) { const html = ssr(node); for (const s of needles) expect(html).toContain(s); }
    expect(ssr(<Button status="success" confirmLabel="Saved">Save</Button>)).toMatch(/role="status"[^>]*>Saved</);
    expect([ssr(<Button>Plan</Button>).includes("btn-confirm"), ssr(<ListRow title="Static" />).includes("<button")])
      .toEqual([false, false]);

    for (const [prov, data, spoken, visible] of [
      [byModel("coach"), "model", "Written by AI", "AI"], [byJev("suggest-options"), "jev", "Ranked by AI", "AI ranked"],
    ] as const) {
      const v = render(<AiLabel provenance={prov} />), el = v.container.querySelector("[data-ai-label]")!;
      expect([Boolean(screen.getByText(spoken)), attr(el, "data-ai-label"),
        el.querySelector("[aria-hidden='true']")!.textContent]).toEqual([true, data, visible]);
      if (data === "model") expect([el.className.includes("text-tiny"), el.className.includes("text-graphite")]).toEqual([true, true]);
      v.unmount();
    }
    for (const prov of [byJev("coach-intent"), byJev(), BY_APP, undefined, null]) {
      expect(render(<AiLabel provenance={prov} />).container.innerHTML).toBe("");
    }
    expect(render(<DietaryTextHint offer={null} />).container.innerHTML).toBe("");
    const onAddRule = vi.fn(), d1 = render(<DietaryTextHint offer="rule_editor" onAddRule={onAddRule} />);
    expect(role("status").textContent).toContain("food rule");
    expect(role("status").textContent?.toLowerCase()).not.toMatch(/diagnos|you have|see a doctor/);
    clickBtn("Add it as a rule"); expect(onAddRule).toHaveBeenCalledOnce(); d1.unmount();
    const d2 = render(<DietaryTextHint offer="rule_editor" />); expect(qRole("button")).toBeNull(); d2.unmount();
    render(<DietaryTextHint offer="plain_prefs" onAddRule={vi.fn()} />);
    expect([role("status").textContent?.includes("plain likes and dislikes"), qRole("button")]).toEqual([true, null]);
    render(<DietaryTextHint offer="rule_editor" onAddRule={vi.fn()} />);
    expect(screen.getAllByRole("status").map((n) => n.textContent).join(" ").toLowerCase())
      .not.toMatch(/\b(eat|avoid|don't eat|should eat)\b/); cleanup();

    const r1 = render(<RuleMark mark={{ verdict: "blocked", reason: "Peanut butter has peanut, which your rules exclude." }} />);
    expect([Boolean(screen.getByText("Off your rules")),
      Boolean(screen.getByText("Peanut butter has peanut, which your rules exclude."))]).toEqual([true, true]); r1.unmount();
    const r2 = render(<RuleMark variant="tag" mark={{ verdict: "unknown", reason: "Checking against your updated food rules" }} />);
    expect([r2.container.textContent, attr(r2.container.querySelector("[data-rule-mark='unknown']"), "title")])
      .toEqual(["Check: Checking against your updated food rules", "Checking against your updated food rules"]); r2.unmount();
    const r3 = render(<RuleMark mark={{ verdict: "unknown", reason: "whey protein powder is not in your foods." }} />);
    expect(screen.getByText("Whey protein powder is not in your foods.")).toBeTruthy(); r3.unmount();
    const long = "Pneumonoultramicroscopicsilicovolcanoconiosisflavouredcrisps is not in your foods.";
    const r4 = render(<RuleMark mark={{ verdict: "unknown", reason: long }} />);
    expect([screen.getByText(long).className.includes("break-words"),
      screen.getByText(long).className.includes("min-w-0")]).toEqual([true, true]); r4.unmount();
    expect(render(<RuleMark mark={null} />).container.innerHTML).toBe("");
  });
});
