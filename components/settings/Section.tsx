export default function SettingsSection({
  anchor,
  title,
  children,
}: {
  anchor?: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section id={anchor} tabIndex={anchor ? -1 : undefined} className="jados-setting flex flex-col gap-3" aria-label={title}>
      <h2 className="m-0 px-1 font-display text-heading-sm font-semibold leading-heading-sm tracking-heading-sm text-charcoal">
        {title}
      </h2>
      {children}
    </section>
  );
}
