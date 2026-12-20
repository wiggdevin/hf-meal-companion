// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { bindAccount, unbindAccount } from "@/lib/device/account";
import { __resetScrollLockForTests } from "@/lib/dom/scroll-lock";
import { TEST_USER } from "@/tests/helpers/account";
import { deferred, NOOP } from "./_ui_fixtures";
import { btn, clickBtn, draw, typeIn } from "./_ui_helpers";

const { default: AddFoodSheet } = await import("@/components/AddFoodSheet");
const addLabel = "Add to my foods";
const openAndFill = (onAdd = vi.fn()) => {
  draw(<AddFoodSheet existing={{}} startCustom onAdd={onAdd} onClose={NOOP} />);
  typeIn(screen.getByLabelText("Food name"), "Protein bar");
  typeIn(screen.getByLabelText("Protein g"), "20");
  return onAdd;
};
beforeEach(() => { unbindAccount(); bindAccount(TEST_USER); });
afterEach(() => { cleanup(); __resetScrollLockForTests(); vi.restoreAllMocks(); });

it("adds a typed label food once per double tap, again on edit, retries on refusal, and blocks in flight", async () => {
  let onAdd = openAndFill();
  clickBtn(addLabel); clickBtn(addLabel); expect(onAdd).toHaveBeenCalledTimes(1);
  typeIn(screen.getByLabelText("Food name"), "Protein bar, chocolate");
  clickBtn(addLabel); expect(onAdd).toHaveBeenCalledTimes(2);
  const msg = "The server would not take that one. Try again.";
  onAdd = openAndFill(vi.fn().mockResolvedValueOnce(msg).mockResolvedValueOnce(undefined));
  clickBtn(addLabel); await screen.findByText(msg);
  expect((screen.getByLabelText("Food name") as HTMLInputElement).value).toBe("Protein bar");
  clickBtn(addLabel); await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(2));
  expect(onAdd.mock.calls[1][0]).toMatchObject({ name: "Protein bar" });
  await waitFor(() => expect(screen.queryByText(msg)).toBeNull());
  const reply = deferred<string | void>();
  onAdd = openAndFill(vi.fn(() => reply.promise));
  const add = btn(addLabel);
  fireEvent.click(add); fireEvent.click(add);
  await act(async () => reply.resolve(undefined));
  fireEvent.click(add); expect(onAdd).toHaveBeenCalledTimes(1);
});
