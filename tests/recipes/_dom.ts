import { fireEvent, screen, within } from "@testing-library/react";

type Scope = { getByRole: typeof screen.getByRole; queryByRole: typeof screen.queryByRole;
  findByRole: typeof screen.findByRole; getByText: typeof screen.getByText;
  queryByText: typeof screen.queryByText; findByText: typeof screen.findByText };
export const btn = (name: string | RegExp, s: Scope = screen) => s.getByRole("button", { name }) as HTMLButtonElement;
export const qBtn = (name: string | RegExp, s: Scope = screen) => s.queryByRole("button", { name });
export const fBtn = (name: string | RegExp, s: Scope = screen) => s.findByRole("button", { name });
export const tap = (name: string | RegExp, s: Scope = screen) => fireEvent.click(btn(name, s));
export const txt = (t: string | RegExp, s: Scope = screen) => s.getByText(t);
export const qTxt = (t: string | RegExp, s: Scope = screen) => s.queryByText(t);
export const fTxt = (t: string | RegExp, s: Scope = screen) => s.findByText(t);
export const ing = () => within(screen.getByRole("region", { name: "Ingredients" }));
export const dlg = (name?: string) => screen.getByRole("dialog", name ? { name } : undefined);
export const fDlg = (name?: string) => screen.findByRole("dialog", name ? { name } : undefined);
export const qDlg = () => screen.queryByRole("dialog");
