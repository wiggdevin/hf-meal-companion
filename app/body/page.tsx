import type { Metadata } from "next";
import TrainView from "@/app/train/TrainView";
import { APP_NAME } from "@/lib/brand";

export const metadata: Metadata = { title: `Train — ${APP_NAME}` };

/** Train's old address. It renders the page instead of redirecting: a redirected page is never put
 *  in the service worker's cache, so `/body` would fall back to Today offline. */
export default function BodyPage() {
  return <TrainView />;
}
