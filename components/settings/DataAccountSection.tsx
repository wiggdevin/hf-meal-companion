import SettingsSection from "./Section";
export default function DataAccountSection({ children }: { children: React.ReactNode }) {
  return <SettingsSection anchor="account" title="Data & account">
    <div className="shell"><div className="surface flex flex-col divide-y divide-hairline">{children}</div></div>
  </SettingsSection>;
}
