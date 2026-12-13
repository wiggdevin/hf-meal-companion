/** The pure parts of journey A8: the meals it posts, the leak check and the agent tools it looks for. */
import { describe, expect, it } from "vitest";
import { FOOD_DB } from "@/lib/food-db";
import { registerTools } from "@/lib/mcp/registry";
import { TOKEN_SCOPES } from "@/lib/mcp/scopes";
import { missingIntents } from "../../scripts/readiness/jados-journey.agent.mjs";
import { AVOIDED, COMMUNITY_INTENTS, CREATOR_POSTS, OWN_POST, PRIVATE, privateLeaks } from "../../scripts/readiness/jados-journey.community.mjs";

describe("journey A8 helpers", () => {
  it("posts meals made only of foods the app knows by one exact name", () => {
    for (const post of [...CREATOR_POSTS, OWN_POST]) for (const item of post.ingredients) {
      expect(FOOD_DB.filter((f) => f.name.toLowerCase() === item.name.toLowerCase()), item.name).toHaveLength(1);
    }
  });
  it("avoids a food only the second meal holds", () => {
    const holds = CREATOR_POSTS.map((p) => p.ingredients.some((i: { name: string }) => i.name.toLowerCase() === AVOIDED));
    expect(holds).toEqual([false, true]);
  });
  it("finds a private field by its key or its value, and passes a public post", () => {
    const who = { email: "jados-a-x@example.test", userId: "11111111-1111-4111-8111-111111111111" };
    const post = { items: [{ caption: "oats", author: { handle: "a8_creator", publicProfileId: "p" } }], nextCursor: null };
    expect(privateLeaks(post, who)).toEqual([]);
    expect(privateLeaks({ ...post, user_id: who.userId }, who)).toEqual(["key user_id", "account id"]);
    expect(privateLeaks({ ...post, about: who.email, age: PRIVATE.birthDate }, who)).toEqual(["email", "birthDate"]);
  });
  it("finds no agent tool for Community today", () => {
    const names: string[] = [];
    registerTools({ registerTool: (name: string) => { names.push(name); } } as never,
      { admin: {}, userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", scopes: [...TOKEN_SCOPES] } as never);
    expect(missingIntents(names, COMMUNITY_INTENTS)).toEqual(Object.keys(COMMUNITY_INTENTS));
  });
});
