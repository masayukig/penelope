import { WARDROBE_SAMPLE_MAX_BYTES } from "@penelope/contract";

function transparentWebp(bytes: Buffer, limit: number): boolean {
  if (bytes.length < 26 || bytes.toString("latin1", 0, 4) !== "RIFF" || bytes.toString("latin1", 8, 12) !== "WEBP" ||
      bytes.readUInt32LE(4) + 8 !== bytes.length) return false;
  let canvas: { width: number; height: number } | undefined;
  let frame: { width: number; height: number } | undefined;
  let alpha = false;
  let alphaChunk = false;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const type = bytes.toString("latin1", offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    const start = offset + 8;
    offset = start + size + (size % 2);
    if (offset > bytes.length) return false;
    switch (type) {
      case "VP8X":
        if (start !== 20 || size !== 10 || (bytes[start]! & 0x12) !== 0x10) return false;
        canvas = { width: bytes.readUIntLE(start + 4, 3) + 1, height: bytes.readUIntLE(start + 7, 3) + 1 };
        break;
      case "ALPH":
        if (!canvas || frame || alphaChunk || size < 2) return false;
        alphaChunk = true;
        break;
      case "VP8L": {
        if (frame || alphaChunk || size < 6 || bytes[start] !== 0x2f) return false;
        const bits = bytes.readUInt32LE(start + 1);
        if (bits >>> 29) return false;
        alpha = (bits & (1 << 28)) !== 0;
        frame = { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
        break;
      }
      case "VP8 ": {
        if (frame || !canvas || !alphaChunk || size < 11 || bytes.readUIntLE(start + 3, 3) !== 0x2a019d || (bytes[start]! & 1)) return false;
        alpha = true;
        frame = { width: bytes.readUInt16LE(start + 6) & 0x3fff, height: bytes.readUInt16LE(start + 8) & 0x3fff };
        break;
      }
      case "ANIM": case "ANMF": return false;
    }
  }
  return offset === bytes.length && frame !== undefined && alpha && frame.width > 0 && frame.height > 0 &&
    frame.width <= limit && frame.height <= limit && (!canvas || (frame.width === canvas.width && frame.height === canvas.height));
}

export function sampleWebp(bytes: Buffer): boolean {
  return bytes.length <= WARDROBE_SAMPLE_MAX_BYTES && transparentWebp(bytes, 768);
}

export function decodeWebp(value: unknown, kind: "sample" | "trial"): Buffer | undefined {
  const limit = kind === "sample" ? WARDROBE_SAMPLE_MAX_BYTES : 8 * 1024 * 1024;
  if (typeof value !== "string" || value.length > Math.ceil(limit / 3) * 4 || value.length % 4 !== 0) return;
  const bytes = Buffer.from(value, "base64");
  if (bytes.length <= limit && bytes.toString("base64") === value && transparentWebp(bytes, kind === "sample" ? 768 : 2048)) return bytes;
}
