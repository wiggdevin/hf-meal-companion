/** Opt-in gate (`JEV_HEALTH_GATE=1`) keeping health-bearing free text off Jev. */
import { mayReachJev } from "@/lib/profile/taste-safety";

export const jevHealthGateOn = (): boolean =>
  typeof process !== "undefined" && process.env?.JEV_HEALTH_GATE === "1";
export const jevTextCleared = (text: string): boolean => mayReachJev(text);
export const JEV_HEALTH_REFUSAL = "health-bearing payload: JEV_HEALTH_GATE is on";
