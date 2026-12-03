import { createHash } from "node:crypto";

import {
  HOUSE_EXPRESSIONS, type HouseExpression, isWardrobeId, type Outfit, type OutfitRef,
  type Pose, type PoseDraft, type PoseSketch, WARDROBE_NAME_MAX, WARDROBE_PROMPT_MAX,
} from "@penelope/contract";
import { isMap, parseDocument, stringify } from "yaml";

export const APPEARANCE = "avatar/appearance.yaml";
export const PARAMS = "avatar/sdctl-params.yaml";
export const WARDROBE = "avatar/wardrobe.yaml";
export const POSES = "avatar/poses.yaml";
export const AVATAR_YAML_MAX = 1024 * 1024;

export type Fields = Record<string, unknown>;
type Listing<T> = { fields: Fields; raw: unknown[]; items: T[] };
export type Outfits = Listing<Outfit> & { wearing: string | null };
export type Poses = Listing<Pose>;

export function fields(value: unknown): Fields | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Fields : undefined;
}

export function expression(value: unknown): value is HouseExpression {
  return typeof value === "string" && (HOUSE_EXPRESSIONS as readonly string[]).includes(value);
}

export function id(value: unknown): value is string {
  return typeof value === "string" && isWardrobeId(value);
}

function text(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length <= max * 2 && [...value].length <= max && value.trim() !== "" && !/[\0\r\n\u0085\u2028\u2029\uD800-\uDFFF]/u.test(value);
}

export function name(value: unknown): value is string { return text(value, WARDROBE_NAME_MAX); }
export function prompt(value: unknown): value is string { return text(value, WARDROBE_PROMPT_MAX); }

export function sketch(input: Fields): PoseSketch | undefined {
  const { prompt: tags, faceless, full_only, shape, moods } = input;
  if (!prompt(tags) || (faceless !== undefined && typeof faceless !== "boolean") ||
      (full_only !== undefined && typeof full_only !== "boolean") || (shape !== undefined && shape !== "portrait" && shape !== "square")) return;
  const base = { prompt: tags, full_only: full_only ?? false, shape: shape ?? "portrait" } as const;
  if (faceless === true) return moods === undefined ? { ...base, faceless } : undefined;
  if (moods === undefined) return base;
  if (!Array.isArray(moods) || !moods.length || !moods.every(expression)) return;
  const [first, ...rest] = new Set<HouseExpression>(moods);
  return { ...base, moods: [first!, ...rest] };
}

export function draft(input: Fields): PoseDraft | undefined {
  const pose = sketch(input);
  const { name: title, named } = input;
  if (!pose || !name(title) || (named !== undefined && typeof named !== "boolean")) return;
  return { ...pose, name: title, named: named ?? false };
}

function items<T extends { id: string }>(raw: unknown[], parse: (entry: Fields) => T | undefined): T[] {
  const used = new Set<string>();
  return raw.flatMap((value) => {
    const entry = fields(value);
    const item = entry && parse(entry);
    if (!item || used.has(item.id)) return [];
    used.add(item.id);
    return [item];
  });
}

function document(bytes: Buffer) {
  if (bytes.length > AVATAR_YAML_MAX) throw new Error("avatar YAML too large");
  const source = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  const doc = parseDocument(source);
  if (doc.errors.length || doc.warnings.length) throw new Error("invalid avatar YAML");
  return { doc, source };
}

function mapping(bytes: Buffer): Fields | undefined {
  try { return fields(document(bytes).doc.toJS({ maxAliasCount: 0 })); }
  catch { return undefined; }
}

export function outfits(bytes: Buffer): Outfits | undefined {
  const data = mapping(bytes);
  if (!data || !Array.isArray(data.outfits) || (data.wearing !== null && !id(data.wearing))) return;
  return {
    fields: data, raw: data.outfits, wearing: data.wearing,
    items: items(data.outfits, ({ id: key, name: title, prompt: tags }) => id(key) && name(title) && prompt(tags) ? { id: key, name: title, prompt: tags } : undefined),
  };
}

export function poses(bytes: Buffer): Poses | undefined {
  const data = mapping(bytes);
  if (!data || !Array.isArray(data.poses)) return;
  return { fields: data, raw: data.poses, items: items(data.poses, (entry) => {
    const parsed = draft(entry);
    const { id: key, by = "self" } = entry;
    if (!id(key) || !parsed || (by !== "self" && by !== "owner")) return;
    return { ...parsed, id: key, by, named: parsed.named ?? false, full_only: parsed.full_only ?? false, shape: parsed.shape ?? "portrait" };
  }) };
}

export function wearing(list: Outfits | undefined): Outfit | undefined {
  return list?.items.find((item) => item.id === list.wearing);
}

export function outfitRef({ id, name }: Outfit): OutfitRef { return { id, name }; }
export function yaml(value: unknown): Buffer { return Buffer.from(stringify(value, { lineWidth: 0 })); }
export function sha(bytes: Buffer | string): string { return createHash("sha256").update(bytes).digest("hex"); }
export function digest(...value: unknown[]): string { return sha(JSON.stringify(value)); }
export function poseDigest(pose: PoseSketch): string {
  return digest(pose.prompt, pose.moods ? [...pose.moods].sort() : null, pose.faceless ?? false, pose.full_only ?? false, pose.shape ?? "portrait");
}

export function legacyWardrobe(bytes: Buffer): { wardrobe: Buffer; appearance: Buffer } {
  const { doc, source } = document(bytes);
  const data = fields(doc.toJS({ maxAliasCount: 0 }));
  if (!data || !isMap(doc.contents) || doc.contents.flow) throw new Error("invalid legacy appearance");
  const { outfit, outfitName = "outfit-1" } = data;
  let legacy: Outfit | undefined;
  if (outfit !== undefined) {
    const tags = typeof outfit === "string" ? outfit.split("\n").map((line) => line.trim()).filter(Boolean).join(" ") : undefined;
    if (!prompt(tags) || !name(outfitName)) throw new Error("invalid legacy outfit");
    legacy = { id: "outfit-1", name: outfitName, prompt: tags };
  }
  const remove: [number, number][] = [];
  for (const { key, value } of doc.contents.items) {
    if (!("value" in (key ?? {})) || !["outfit", "outfitName"].includes((key as { value: string }).value)) continue;
    if (!key?.range) throw new Error("invalid legacy key");
    const start = source.lastIndexOf("\n", key.range[0] - 1) + 1;
    const end = value?.range?.[1] ?? key.range[1];
    const newline = source.indexOf("\n", Math.max(start, end - 1));
    // Block scalar ranges can include the final newline, but not the next line.
    remove.push([start, newline === -1 ? source.length : newline + 1]);
  }
  let appearance = source;
  for (const [start, end] of remove.reverse()) appearance = appearance.slice(0, start) + appearance.slice(end);
  return { wardrobe: yaml({ wearing: legacy?.id ?? null, outfits: legacy ? [legacy] : [] }), appearance: Buffer.from(appearance) };
}
