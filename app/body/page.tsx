import type { Metadata } from "next";
import TrainView from "@/app/train/TrainView";
import { APP_NAME } from "@/lib/brand";
export const metadata: Metadata = { title: `Train — ${APP_NAME}` };
// Render in place (no redirect) so the service worker caches /body offline.
export default function BodyPage() { return <TrainView bodyOpen />; }
