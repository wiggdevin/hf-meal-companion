import Link from "next/link";
import Card from "@/components/settings/Card";
import SettingsSection from "@/components/settings/Section";
import { CAPTION, CARD_TITLE } from "@/components/settings/settings-styles";

export const PROCESSORS: readonly { name: string; what: string }[] = [
  { name: "Supabase", what: "Stores your account, logs, plans and settings." },
  { name: "Vercel", what: "Runs the app's servers." },
  { name: "Google Gemini", what: "Reads coach messages and what the coach looks up for them (such as sleep, weight, workouts, your shopping list or your pantry), meals you describe, voice notes, photos and plan documents, and writes the weekly review." },
  { name: "OpenRouter", what: "Reads meals you describe, meal and label photos and plan documents, and can answer the coach. It passes each request to the model it names." },
  { name: "TypeSafe (Jev)", what: "Sorts short text: what a coach message asks for, your likes and dislikes, food facts, the order of suggestions, and whether a coach reply matches what it did." },
  { name: "USDA FoodData Central and Open Food Facts", what: "Receive the barcode number when you scan a product." },
  { name: "OpenStreetMap", what: "The area and country you type, and rounded coordinates, go through our server. Map tiles load straight from OpenStreetMap, which sees your IP address and the part of the map you are looking at." },
  { name: "Shopify", what: "Only when you look for a product: receives the words of the search, the most you want to pay and your country, through our server. The search does not say who asks. Pictures of products load from it directly, so it sees your IP address then. A product opens at the shop itself, under the shop's own terms." },
  { name: "Oura", what: "Only if you connect it: the app reads your sleep and activity from your Oura account." },
];
export default function ProcessorsSection() {
  return <SettingsSection title="Who handles your data"><Card>
    <p className={`m-0 ${CAPTION}`}>These services process what you enter so the app can work.</p>
    <ul className="m-0 flex list-none flex-col gap-3 p-0">{PROCESSORS.map((p) => <li key={p.name} className="flex flex-col gap-1">
      <span className={CARD_TITLE}>{p.name}</span><span className={CAPTION}>{p.what}</span></li>)}</ul>
    <Link href="/privacy" className="tap inline-flex min-h-11 min-w-11 items-center self-start text-caption font-medium text-link underline underline-offset-2">
      Read the privacy page</Link>
  </Card></SettingsSection>;
}
