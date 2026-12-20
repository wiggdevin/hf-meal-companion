/** Routes `adminClient()` to an in-memory fake in target-write unit tests. */
export const adminFake: { client: unknown } = { client: null };
export const adminModule = {
  adminClient: () => {
    if (!adminFake.client) throw new Error("admin-fake: no fake client set for this test");
    return adminFake.client;
  },
};
