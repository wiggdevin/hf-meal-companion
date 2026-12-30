/** "Yellowfin sole" does not speak for the tuna beside it. */
import { expect, it } from "vitest";
import { evaluateNewFacet } from "@/lib/policy/profiles/new-facets";

it.each([
  ["Tuna and yellowfin sole", "present"], ["Tuna", "present"], ["Tuna and sole", "present"],
  ["Yellowfin sole", "absent"], ["Tuna and yellowfin-sole", "present"], ["Tuna, yellowfin\u2011sole", "present"],
  ["Tuna, AlbacoreYellowfin-Sole", "present"], ["Yellowfin-sole", "absent"], ["Yellowfin tuna", "absent"],
])("%s is %s", (text, expected) => expect(evaluateNewFacet("high_mercury_fish", { text })).toBe(expected));
