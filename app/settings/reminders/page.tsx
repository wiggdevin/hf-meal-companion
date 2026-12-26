import type { Metadata } from "next";
import RemindersView from "@/components/settings/RemindersView";
import PageTitle from "@/components/ui/PageTitle";
import { APP_NAME } from "@/lib/brand";
export const metadata: Metadata = { title: `Reminders — ${APP_NAME}` };
export default function RemindersPage() {
  return <main className="page-safe-top mx-auto flex w-full max-w-md flex-col gap-4 px-4 pb-8">
    <PageTitle title="Reminders" back={{ href: "/settings", label: "Settings" }} /><RemindersView /></main>;
}
