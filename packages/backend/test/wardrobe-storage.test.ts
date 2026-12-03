import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { it, type TestContext } from "node:test";

import { Drawer } from "../src/drawer.ts";
import { close, HttpError, listenTcp } from "../src/http.ts";
import { Memory } from "../src/memory.ts";
import { outfitChanges } from "../src/outfit-changes.ts";
import { Wardrobe } from "../src/wardrobe.ts";
import { wardrobeSandbox, wardrobeUi } from "../src/wardrobe-api.ts";
import { legacyWardrobe, outfits } from "../src/wardrobe-format.ts";
import { ask, tempDir } from "./support.ts";

const avatarFixtures = path.resolve(import.meta.dirname, "../../../assets/avatars");

it("preserves the body, examples and original outfit across the five legacy appearances", () => {
  for (const tag of ["aki", "myao", "natsumi", "penelope", "sayaka"]) {
    const appearance = readFileSync(path.join(avatarFixtures, tag, "appearance.yaml"), "utf8");
    const original = /^outfit: "(.+)"$/m.exec(appearance)?.[1];
    const tags = original ?? outfits(readFileSync(path.join(avatarFixtures, tag, "wardrobe.yaml")))?.items[0]?.prompt;
    assert.ok(tags, tag);
    const legacy = original === undefined ? `${appearance}\noutfit: ${JSON.stringify(tags)}\n` : appearance;
    const migrated = legacyWardrobe(Buffer.from(legacy));
    assert.equal(migrated.appearance.toString(), legacy.replace(/^outfit(?:Name)?: [^\r\n]*\n/gm, ""), tag);
    assert.equal(outfits(migrated.wardrobe)?.items[0]?.prompt, tags, tag);
  }
});

async function setup(t: TestContext, files: Record<string, string | Buffer>) {
  const dir = tempDir(t);
  for (const [file, bytes] of Object.entries({ "appearance.yaml": "body: example\n", ...files })) {
    const target = path.join(dir, "avatar", file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, bytes);
  }
  const memory = new Memory(dir, { name: "Fixture", email: "fixture@example.com" });
  await memory.commit({ agent: "main", turnId: "initial" });
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" });
  const wardrobe = new Wardrobe(memory, dir, undefined, () => {});
  await wardrobe.refresh();
  memory.afterCommit(async () => { await wardrobe.refresh(); });
  return { dir, git, wardrobe };
}

it("rolls back a failed migration, so it can retry without losing the old outfit", async (t) => {
  const appearance = "body: example\noutfit: red coat\noutfitName: Coat\n";
  const { dir, git, wardrobe } = await setup(t, { "appearance.yaml": appearance });
  const locked = path.join(dir, ".git/index.lock");
  writeFileSync(locked, "");
  await wardrobe.migrate([]);
  assert.equal(wardrobe.status().outfit, null);
  assert.equal(readFileSync(path.join(dir, "avatar/appearance.yaml"), "utf8"), appearance);
  assert.equal(git("--no-optional-locks", "status", "--porcelain"), "");
  unlinkSync(locked);
  await wardrobe.migrate([]);
  assert.deepEqual(wardrobe.status().outfit, { id: "outfit-1", name: "Coat" });
});

for (const [label, outfit] of [["blank", " \\n "], ["too long", "x".repeat(1001)]]) {
  it(`keeps the old appearance intact when the normalized outfit is ${label}`, async (t) => {
    const appearance = `body: example\noutfit: "${outfit}"\noutfitName: Coat\n`;
    const { dir, git, wardrobe } = await setup(t, { "appearance.yaml": appearance });
    const head = git("rev-parse", "HEAD");
    await wardrobe.migrate([]);
    assert.equal(git("rev-parse", "HEAD"), head);
    assert.equal(readFileSync(path.join(dir, "avatar/appearance.yaml"), "utf8"), appearance);
    assert.equal(git("status", "--porcelain"), "");
  });
}

const twoOutfits = "wearing: coat\noutfits:\n  - {id: coat, name: Red coat, prompt: red coat}\n  - {id: knit, name: Knit, prompt: white knit}\n";
const namedPose = "poses:\n  - {id: wave, name: Wave, prompt: wave, named: true}\n";
const opaqueWebp = "UklGRjwAAABXRUJQVlA4IDAAAADQAQCdASoCAAIAAgA0JaACdLoB+AADsAD+8MQL/yC5YXXI1/8gP+QH/ID/+PIAAAA=";
const opaqueLosslessWebp = "UklGRhwAAABXRUJQVlA4TA8AAAAvAUAAAAcQ/Y/+ByKi/wEA";
const transparentWebp = "UklGRh4AAABXRUJQVlA4TBIAAAAvAUAAEA8wLDEW8x84JiCi/xE=";

it("leaves a confirmed wardrobe in place when it starts alongside obsolete appearance fields", async (t) => {
  const appearance = "body: example\noutfit: old suit\noutfitName: Suit\n";
  const { dir, git, wardrobe } = await setup(t, { "appearance.yaml": appearance, "wardrobe.yaml": twoOutfits });
  const head = git("rev-parse", "HEAD");
  await wardrobe.migrate([]);
  assert.equal(git("rev-parse", "HEAD"), head);
  assert.equal(readFileSync(path.join(dir, "avatar/appearance.yaml"), "utf8"), appearance);
  assert.deepEqual(wardrobe.status().outfit, { id: "coat", name: "Red coat" });
});

it("accepts an opaque outfit sample through PUT", async (t) => {
  const { dir, wardrobe } = await setup(t, { "wardrobe.yaml": twoOutfits });
  const drawer = new Drawer(dir, wardrobe, () => null, Date.now);
  t.after(() => drawer.close());
  const server = await listenTcp((req, res) => wardrobeSandbox({ wardrobe, drawer }, new URL(req.url!, "http://localhost"), req, res, 4096), "127.0.0.1", 0);
  t.after(() => close(server));
  const result = await ask({ port: (server.address() as AddressInfo).port }, "/v1/wardrobe/samples/outfits/coat", {
    method: "PUT", json: { agent: "main", data: opaqueWebp },
  });
  assert.equal(result.status, 204);
  const hash = wardrobe.status().wardrobe_view?.outfit_sample;
  assert.ok(hash);
  assert.deepEqual(wardrobe.sample(hash), Buffer.from(opaqueWebp, "base64"));
});

it("returns 405 for unsupported methods on known sandbox wardrobe routes", async (t) => {
  const { dir, wardrobe } = await setup(t, {});
  const drawer = new Drawer(dir, wardrobe, () => null, Date.now);
  t.after(() => drawer.close());
  const server = await listenTcp((req, res) => wardrobeSandbox({ wardrobe, drawer }, new URL(req.url!, "http://localhost"), req, res, 4096), "127.0.0.1", 0);
  t.after(() => close(server));
  const target = { port: (server.address() as AddressInfo).port };
  for (const pathname of ["/v1/wardrobe", "/v1/wardrobe/samples/outfits/coat", "/v1/drawer/trials/example"]) {
    assert.equal((await ask(target, pathname, { method: "PATCH" })).status, 405, pathname);
  }
});

it("serves the sample for a pose named trials without routing it to a trial", async (t) => {
  const image = Buffer.from(transparentWebp, "base64");
  const { dir, wardrobe } = await setup(t, {
    "wardrobe.yaml": twoOutfits, "poses.yaml": namedPose.replace("id: wave", "id: trials"), "poses/trials.webp": image,
  });
  const drawer = new Drawer(dir, wardrobe, () => null, Date.now);
  t.after(() => drawer.close());
  const server = await listenTcp((req, res) => wardrobeUi({ wardrobe, drawer }, new URL(req.url!, "http://localhost"), req, res, 4096), "127.0.0.1", 0);
  t.after(() => close(server));
  const result = await ask({ port: (server.address() as AddressInfo).port }, "/api/poses/trials/sample");
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, image);
});

it("lists and serves a committed opaque pose sample", async (t) => {
  const image = Buffer.from(opaqueWebp, "base64");
  const { wardrobe } = await setup(t, { "wardrobe.yaml": twoOutfits, "poses.yaml": namedPose, "poses/wave.webp": image });
  assert.equal(wardrobe.poses().poses[0]?.sample, true);
  assert.deepEqual(await wardrobe.poseSample("wave"), image);
  const hash = wardrobe.status().wardrobe_view?.named_poses[0]?.sample;
  assert.ok(hash);
  assert.deepEqual(wardrobe.sample(hash), image);
});

it("does not advertise an unreadable committed sample", async (t) => {
  const { wardrobe } = await setup(t, { "wardrobe.yaml": twoOutfits, "poses.yaml": namedPose, "poses/wave.webp": "not WebP" });
  assert.equal(await wardrobe.poseSample("wave"), undefined);
  assert.equal(wardrobe.status().wardrobe_view?.named_poses[0]?.sample, undefined);
  assert.equal(wardrobe.poses().poses[0]?.sample, false);
});

it("stops serving a sample when the photo status no longer references it", async (t) => {
  const { wardrobe } = await setup(t, { "wardrobe.yaml": twoOutfits });
  const image = Buffer.from(transparentWebp, "base64");
  await wardrobe.putSample("outfits", "coat", image);
  const hash = wardrobe.status().wardrobe_view?.outfit_sample;
  assert.ok(hash);
  assert.deepEqual(wardrobe.sample(hash), image);
  await wardrobe.wear("knit");
  assert.equal(wardrobe.sample(hash), undefined);
});

it("keeps the upper cursor fixed while paging through later outfit changes", async (t) => {
  const { wardrobe } = await setup(t, { "wardrobe.yaml": twoOutfits });
  const changes = (query: Record<string, string>) => outfitChanges(wardrobe.git, wardrobe.head(), new URLSearchParams(query), Date.now());
  const { through: start } = await changes({});
  for (let i = 0; i < 9; i++) await wardrobe.wear(i % 2 === 0 ? "knit" : "coat");
  const first = await changes({ after: start });
  assert.equal(first.changes.length, 8);
  assert.ok(first.next);
  await wardrobe.wear("coat");
  const second = await changes({ after: first.next, through: first.through });
  assert.deepEqual(second.changes.map(({ outfit }) => outfit.id), ["knit"]);
  assert.equal(second.next, undefined);
});

it("accepts an opaque trial sample alongside a transparent frame", async (t) => {
  const { dir, wardrobe } = await setup(t, { "wardrobe.yaml": twoOutfits });
  const drawer = new Drawer(dir, wardrobe, () => "happy", Date.now);
  t.after(() => drawer.close());
  await drawer.work(undefined, 0);
  const sketch = { prompt: "wave", full_only: true };
  const trial = drawer.request(sketch);
  const { source } = (await drawer.work(undefined, 0)).trials[0]!;
  drawer.report(trial.id, { state: "done", seconds: 1, source, full_only: true, images: { full: transparentWebp }, sample: opaqueLosslessWebp });
  assert.deepEqual(drawer.sample(trial.id, sketch, wardrobe.source()), Buffer.from(opaqueLosslessWebp, "base64"));
});

it("rejects an opaque trial frame even when the sample is valid", async (t) => {
  const { dir, wardrobe } = await setup(t, { "wardrobe.yaml": twoOutfits });
  const drawer = new Drawer(dir, wardrobe, () => "happy", Date.now);
  t.after(() => drawer.close());
  await drawer.work(undefined, 0);
  const trial = drawer.request({ prompt: "wave", full_only: true });
  const { source } = (await drawer.work(undefined, 0)).trials[0]!;
  assert.throws(() => drawer.report(trial.id, {
    state: "done", seconds: 1, source, full_only: true, images: { full: opaqueWebp }, sample: transparentWebp,
  }), (error: unknown) => error instanceof HttpError && error.status === 400);
});

it("does not advance the work revision for a duplicate drawing report", async (t) => {
  const { dir, wardrobe } = await setup(t, { "wardrobe.yaml": twoOutfits });
  const drawer = new Drawer(dir, wardrobe, () => "happy", Date.now);
  t.after(() => drawer.close());
  await drawer.work(undefined, 0);
  const trial = drawer.request({ prompt: "wave" });
  drawer.report(trial.id, { state: "drawing" });
  const { rev } = await drawer.work(undefined, 0);
  drawer.report(trial.id, { state: "drawing" });
  assert.equal((await drawer.work(undefined, 0)).rev, rev);
});

it("keeps the face fixed and rejects a finished trial whose outfit changed before delivery", async (t) => {
  const { dir, wardrobe } = await setup(t, { "wardrobe.yaml": twoOutfits });
  let face: "happy" | "sad" = "happy";
  const drawer = new Drawer(dir, wardrobe, () => face, Date.now);
  t.after(() => drawer.close());
  // Polls without a wait do not need a response stream.
  await drawer.work(undefined, 0);
  const trial = drawer.request({ prompt: "wave", full_only: true });
  face = "sad";
  const order = (await drawer.work(undefined, 0)).trials[0]!;
  assert.equal(order.source.face, "happy");
  await wardrobe.wear("knit");
  assert.throws(() => drawer.report(trial.id, {
    state: "done", seconds: 1, source: order.source, full_only: true, images: { full: transparentWebp }, sample: transparentWebp,
  }), (error: unknown) => error instanceof HttpError && error.status === 409 && error.message === "stale-source");
  assert.equal(drawer.view(trial.id).state, "stale");
});
