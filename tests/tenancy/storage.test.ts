// Refuses any non-local database before anything else runs (review r8).
import "./local-only";
import { beforeAll, describe, expect, it } from "vitest";
import { HAS_BRANCH, adminClient, ensureUser, userClient } from "../helpers/supabase";

const [JPEG, OPTS] = [new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), { contentType: "image/jpeg" }];
const jpeg = (b: Uint8Array<ArrayBuffer>) => new Blob([b], { type: "image/jpeg" });

describe.skipIf(!HAS_BRANCH)("media bucket (spec 3.3)", () => {
  let [aFolder, folder, path] = ["", "", ""];
  const adminMedia = () => adminClient().storage.from("media");
  const bucketAsA = async () => (await userClient(await ensureUser("a"))).storage.from("media");
  beforeAll(async () => {
    const [a, b] = await Promise.all([ensureUser("a"), ensureUser("b")]);
    [aFolder, folder, path] = [a.id, b.id, `${b.id}/canary-${crypto.randomUUID()}.jpg`];
    expect((await adminMedia().upload(path, jpeg(JPEG), OPTS)).error).toBeNull();
  });
  it("A cannot upload directly to her own folder or B's folder", async () => {
    for (const dir of [aFolder, folder]) {
      const target = `${dir}/canary-${crypto.randomUUID()}.jpg`;
      expect((await (await bucketAsA()).upload(target, jpeg(JPEG), OPTS)).error).not.toBeNull();
      expect((await adminMedia().download(target)).data).toBeNull();
    }
  });
  it("A can upload through a server-signed URL and read her own object (control)", async () => {
    const own = `${aFolder}/${crypto.randomUUID()}.jpg`;
    const signed = await adminMedia().createSignedUploadUrl(own);
    expect(signed.error).toBeNull();
    expect((await (await bucketAsA()).uploadToSignedUrl(own, signed.data!.token, jpeg(JPEG), OPTS)).error).toBeNull();
    const read = await (await bucketAsA()).download(own);
    expect([read.error, new Uint8Array(await read.data!.arrayBuffer())]).toEqual([null, JPEG]);
  });
  it("A cannot download, list, overwrite or delete B's object", async () => {
    const bucket = await bucketAsA();
    expect([(await bucket.download(path)).data, (await bucket.list(folder)).data ?? []]).toEqual([null, []]);
    expect((await bucket.upload(path, jpeg(new Uint8Array([1, 2, 3])), { ...OPTS, upsert: true })).error).not.toBeNull();
    await bucket.remove([path]);
    const still = await adminMedia().download(path);
    expect([still.error, new Uint8Array(await still.data!.arrayBuffer())]).toEqual([null, JPEG]);
  });
});
