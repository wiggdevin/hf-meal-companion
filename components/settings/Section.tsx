import { CARD_TITLE } from "./settings-styles";

/** One named group inside an open row of a settings menu. The row draws the card, so a group draws none. */
export default function SettingsSection({ title, titled = true, children }: { title: string; titled?: boolean; children: React.ReactNode }) {
  return <section aria-label={title} className="flex flex-col gap-4">
    {titled && <h3 className={`m-0 ${CARD_TITLE}`}>{title}</h3>}{children}</section>;
}
