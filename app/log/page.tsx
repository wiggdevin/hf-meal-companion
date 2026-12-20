import { redirect } from "next/navigation";
import { logRedirectPath } from "@/lib/log/log-intent";
export default async function LogPage(
  { searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> },
): Promise<never> { redirect(logRedirectPath(await searchParams)); }
