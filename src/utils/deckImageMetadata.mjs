const PNG_SIGNATURE = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
const KEYWORD = "TCGBuilderDeck";
const VERSION = 1;
const MAX_METADATA_BYTES = 1024 * 1024;
const MAX_DECK_QUANTITY = 100000;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
const prefix = encoder.encode(KEYWORD + "\0\0\0\0\0");
const chunkType = encoder.encode("iTXt");

const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let bit = 0; bit < 8; bit++) {
    i = (i & 1) ? (0xedb88320 ^ (i >>> 1)) : (i >>> 1);
  }
  return i >>> 0;
});

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export function isPngImage(bytes) {
  return bytes.length >= PNG_SIGNATURE.length &&
    PNG_SIGNATURE.every((byte, i) => bytes[i] === byte);
}

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isSafeKey = value => typeof value === "string" && value.trim() &&
  value.length <= 256 && !["__proto__", "prototype", "constructor"].includes(value);
const isPositiveQuantity = value => Number.isSafeInteger(value) && value > 0;

function invalid(message = "Invalid embedded deck data.") {
  throw new Error(message);
}

function sanitizeDeck(deck, acceptLegacy = false) {
  if (!isRecord(deck)) invalid();
  let total = 0;
  const entries = [];
  for (const [id, raw] of Object.entries(deck)) {
    if (!isSafeKey(id)) invalid();
    const entry = isRecord(raw) ? raw : acceptLegacy ? { count: raw } : null;
    if (!entry) invalid();
    const rawCount = entry.count ?? (acceptLegacy ? entry.qty ?? entry.quantity : undefined);
    const count = acceptLegacy ? Number(rawCount) : rawCount;
    if (acceptLegacy && count === 0 && !entry.group) continue;
    if (!isPositiveQuantity(count)) invalid("Invalid quantity in embedded deck.");
    total += count;
    if (total > MAX_DECK_QUANTITY) invalid("Embedded deck is too large.");
    const clean = { count };
    let group = entry.group;
    if (acceptLegacy && typeof group === "string" && group.trim()) {
      group = Object.fromEntries([[group, count]]);
    }
    if (group != null) {
      if (!isRecord(group)) invalid("Invalid pile allocation in embedded deck.");
      let assigned = 0;
      const groups = [];
      for (const [name, rawQty] of Object.entries(group)) {
        const qty = acceptLegacy ? Number(rawQty) : rawQty;
        if (!isSafeKey(name) || !isPositiveQuantity(qty)) invalid("Invalid pile allocation in embedded deck.");
        assigned += qty;
        groups.push([name, qty]);
      }
      if (assigned > count) invalid("Pile quantities exceed the card count in embedded deck.");
      clean.group = Object.fromEntries(groups);
    }
    if (entry.tags != null) {
      if (!Array.isArray(entry.tags) || !entry.tags.every(tag => typeof tag === "string")) invalid("Invalid tags in embedded deck.");
      clean.tags = [...entry.tags];
    }
    entries.push([id, clean]);
  }
  if (!entries.length) invalid("No cards found in embedded deck.");
  return Object.fromEntries(entries);
}

function sanitizeMetadata(value, acceptLegacy = false) {
  if (!isRecord(value) || value.version !== VERSION) invalid("Unsupported deck image version.");
  if (typeof value.game !== "string" || !value.game.trim() || value.game.length > 128 ||
      typeof value.name !== "string" || value.name.length > 4096) invalid();
  const deck = sanitizeDeck(value.deck, acceptLegacy);
  const output = { version: VERSION, game: value.game, name: value.name, deck };
  if (value.shareCode != null && value.shareCode !== "") {
    if (typeof value.shareCode !== "string" || value.shareCode.length > 256) invalid();
    output.shareCode = value.shareCode;
    if (value.shareKind === "repository") output.shareKind = "repository";
  }
  if (value.octgnOverrides != null) {
    if (!isRecord(value.octgnOverrides)) invalid();
    const overrides = [];
    for (const [id, group] of Object.entries(value.octgnOverrides)) {
      if (!Object.hasOwn(deck, id)) continue;
      if (!isSafeKey(group)) invalid();
      overrides.push([id, group]);
    }
    if (overrides.length) output.octgnOverrides = Object.fromEntries(overrides);
  }
  return output;
}

export function createDeckImageMetadata({ game, name, deck, shareCode, shareKind, octgnOverrides }) {
  return sanitizeMetadata({
    version: VERSION, game, name: name || "Deck", deck,
    shareCode, shareKind, octgnOverrides,
  }, true);
}

function inspectPng(bytes, visitor) {
  if (!isPngImage(bytes)) invalid("Not a valid PNG image.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = PNG_SIGNATURE.length;
  let first = true;
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset);
    if (length > 0x7fffffff || length > bytes.length - offset - 12) invalid("Invalid PNG chunk length.");
    const end = offset + 12 + length;
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    if (first && (type !== "IHDR" || length !== 13)) invalid("Invalid PNG header.");
    first = false;
    visitor({ type, offset, end, length, view });
    if (type === "IEND") {
      if (length !== 0) invalid("Invalid PNG end chunk.");
      return;
    }
    offset = end;
  }
  invalid("Incomplete PNG image.");
}

function isDeckTextChunk(bytes, { type, offset, length }) {
  if (type !== "iTXt" || length < KEYWORD.length + 1) return false;
  return prefix.subarray(0, KEYWORD.length + 1)
    .every((byte, index) => bytes[offset + 8 + index] === byte);
}

export function readDeckImageMetadata(bytes) {
  let result = null;
  inspectPng(bytes, chunk => {
    if (!isDeckTextChunk(bytes, chunk)) return;
    if (result !== null) invalid("Duplicate embedded deck data.");
    const { offset, end, length, view } = chunk;
    if (length > MAX_METADATA_BYTES || length < prefix.length) invalid("Invalid embedded deck data size.");
    if (view.getUint32(end - 4) !== crc32(bytes.subarray(offset + 4, end - 4))) {
      invalid("Embedded deck data is damaged.");
    }
    if (!prefix.every((byte, i) => bytes[offset + 8 + i] === byte)) {
      invalid("Unsupported embedded deck encoding.");
    }
    let parsed;
    try {
      parsed = JSON.parse(decoder.decode(bytes.subarray(offset + 8 + prefix.length, end - 4)));
    } catch {
      invalid("Embedded deck data is damaged.");
    }
    result = sanitizeMetadata(parsed);
  });
  return result;
}

export function embedDeckImageMetadata(bytes, metadata) {
  const clean = sanitizeMetadata(metadata);
  const payload = encoder.encode(JSON.stringify(clean));
  const length = prefix.length + payload.length;
  if (length > MAX_METADATA_BYTES) invalid("Embedded deck data is too large.");
  let afterHeader = 0;
  inspectPng(bytes, chunk => {
    if (chunk.type === "IHDR" && !afterHeader) afterHeader = chunk.end;
    if (isDeckTextChunk(bytes, chunk)) invalid("PNG already contains embedded deck data.");
  });
  const chunk = new Uint8Array(length + 12);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, length);
  chunk.set(chunkType, 4);
  chunk.set(prefix, 8);
  chunk.set(payload, 8 + prefix.length);
  view.setUint32(chunk.length - 4, crc32(chunk.subarray(4, chunk.length - 4)));
  const result = new Uint8Array(bytes.length + chunk.length);
  result.set(bytes.subarray(0, afterHeader));
  result.set(chunk, afterHeader);
  result.set(bytes.subarray(afterHeader), afterHeader + chunk.length);
  return result;
}
