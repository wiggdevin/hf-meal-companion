// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
import CoachShell from "@/components/coach/CoachShell";
import {unbindAccount} from "@/lib/device/account";
import {bindTestAccount,makeTurn,sendViaDock} from "./_w4c3_shell_harness";
const post=vi.hoisted(()=>vi.fn());
vi.mock("@/lib/coach-client",async original=>({...await original<object>(),postTurn:post,writeCache:vi.fn()}));
afterEach(()=>{cleanup();unbindAccount();vi.clearAllMocks();});
it.each([{kind:"global" as const},{kind:"page" as const,page:"today" as const}])("offers sharing in the actual $kind composer and drops withdrawn grants",async scope=>{
  bindTestAccount();
  post.mockResolvedValue(makeTurn());
  render(<CoachShell userId="user-1" threadId={null} scope={scope} onOpenDraft={vi.fn()} onThreadSaved={vi.fn()}/>);
  fireEvent.click(screen.getByText(/Routine context · Off/));
  fireEvent.click(screen.getByLabelText(/Training week,/));
  sendViaDock("Review today's sleep.");
  await waitFor(()=>expect(post).toHaveBeenCalledTimes(1));
  expect(post.mock.calls[0][0].routineSharing).toEqual({training:true});
  await waitFor(()=>expect(screen.getByText("Stop sharing all").closest("fieldset")?.disabled).toBe(false));
  fireEvent.click(screen.getByText("Stop sharing all"));
  sendViaDock("What time is it?");
  await waitFor(()=>expect(post).toHaveBeenCalledTimes(2));
  expect(post.mock.calls[1][0].routineSharing).toBeUndefined();
});
