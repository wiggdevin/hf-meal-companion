import type { Metadata } from "next";
import TrainView from "@/app/train/TrainView";
import { APP_NAME } from "@/lib/brand";

export const metadata: Metadata = { title: `Train — ${APP_NAME}` };

export default function TrainPage() {
  return <TrainView />;
}
