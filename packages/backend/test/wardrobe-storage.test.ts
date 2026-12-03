import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { it, type TestContext } from "node:test";

import { Drawer } from "../src/drawer.ts";
import { HttpError } from "../src/http.ts";
import { Memory } from "../src/memory.ts";
import { outfitChanges } from "../src/outfit-changes.ts";
import { Wardrobe } from "../src/wardrobe.ts";
import { legacyWardrobe, outfits } from "../src/wardrobe-format.ts";
import { tempDir } from "./support.ts";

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

async function setup(t: TestContext, files: Record<string, string>) {
  const dir = tempDir(t);
  mkdirSync(path.join(dir, "avatar"));
  for (const [file, text] of Object.entries({ "appearance.yaml": "body: example\n", ...files })) writeFileSync(path.join(dir, "avatar", file), text);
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

const twoOutfits = "wearing: coat\noutfits:\n  - {id: coat, name: Red coat, prompt: red coat}\n  - {id: knit, name: Knit, prompt: white knit}\n";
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
