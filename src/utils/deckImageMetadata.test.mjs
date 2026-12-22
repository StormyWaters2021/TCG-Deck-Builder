import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  createDeckImageMetadata,
  embedDeckImageMetadata,
  isPngImage,
  readDeckImageMetadata,
} from "./deckImageMetadata.mjs";

const png = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDA8J+BQc4tBQAUUwLIwUNzkAAAAABJRU5ErkJggg==", "base64"));
const id = "e8c173be-f40a-43fd-bd44-55c9ade34127";
const snapshot = createDeckImageMetadata({
  game: "dbz-fanz",
  name: "Café — 孫悟空",
  deck: {
    [id]: { count: 3, group: { "Life Deck": 2, Sideboard: 1 }, tags: ["tag"] },
    "second-card": { count: 1, group: { Starting: 1 } },
  },
  octgnOverrides: { [id]: "Life Deck", "stale-id": "Starting" },
  shareCode: "n9nnil",
  editToken: "private-token",
});
const embedded = embedDeckImageMetadata(png, snapshot);

test("round-trips exact snapshot, Unicode names, split piles, and a read-only share code", () => {
  assert.deepEqual(readDeckImageMetadata(embedded), snapshot);
  assert.deepEqual(snapshot.deck[id].group, { "Life Deck": 2, Sideboard: 1 });
  assert.equal(snapshot.deck[id].count, 3);
  assert.equal(snapshot.name, "Café — 孫悟空");
  assert.equal(snapshot.shareCode, "n9nnil");
  assert.deepEqual(snapshot.octgnOverrides, { [id]: "Life Deck" });
  assert.ok(!new TextDecoder().decode(embedded).includes("private-token"));
});

test("preserves original PNG bytes exactly apart from the inserted metadata chunk", () => {
  const chunkSize = embedded.byteLength - png.byteLength;
  const afterIHDR = 33;
  assert.deepEqual(embedded.subarray(0, afterIHDR), png.subarray(0, afterIHDR));
  assert.deepEqual(embedded.subarray(afterIHDR + chunkSize), png.subarray(afterIHDR));
  assert.ok(isPngImage(embedded));
});

test("old PNGs return no metadata; non-PNG input is rejected", () => {
  assert.equal(readDeckImageMetadata(png), null);
  assert.throws(() => readDeckImageMetadata(Uint8Array.of(1, 2, 3)), /PNG/);
});

test("corrupted metadata and truncated PNG are rejected", () => {
  const corrupted = embedded.slice();
  corrupted[80] ^= 1;
  assert.throws(() => readDeckImageMetadata(corrupted), /damaged/);
  assert.throws(() => readDeckImageMetadata(embedded.subarray(0, embedded.length - 1)), /Incomplete/);
});

test("never add duplicate deck metadata", () => {
  assert.throws(() => embedDeckImageMetadata(embedded, snapshot), /already contains/);
});

test("rejects invalid game versions, quantities, overallocated piles and dangerous keys", () => {
  assert.throws(() => embedDeckImageMetadata(png, { ...snapshot, version: 2 }), /version/);
  assert.throws(() => createDeckImageMetadata({ game: "x", deck: { a: { count: -1 } } }), /quantity/);
  assert.throws(() => createDeckImageMetadata({ game: "x", deck: { a: { count: 1, group: { Starting: 2 } } } }), /exceed/);
  assert.throws(() => createDeckImageMetadata({ game: "x", deck: JSON.parse('{"__proto__":{"count":1}}') }), /Invalid/);
});

test("supports legacy number and string-pile entries", () => {
  const legacy = createDeckImageMetadata({ game: "x", deck: { a: 2, b: { count: 1, group: "Starting" } } });
  assert.deepEqual(legacy.deck, { a: { count: 2 }, b: { count: 1, group: { Starting: 1 } } });
});

test("records repository code as a distinct source type", () => {
  const deck = createDeckImageMetadata({ game: "x", deck: { a: 1 }, shareKind: "repository", shareCode: "abc123" });
  assert.equal(readDeckImageMetadata(embedDeckImageMetadata(png, deck)).shareKind, "repository");
});

test("metadata overhead for representative deck sizes remains small", () => {
  for (const size of [40, 60, 80, 100]) {
    const deck = Object.fromEntries(Array.from({ length: size }, (_, i) => [
      randomUUID(), { count: 2, group: i % 5 === 0 ? { "Life Deck": 1, Sideboard: 1 } : { "Life Deck": 2 }, tags: [] },
    ]));
    const snapshot = createDeckImageMetadata({ game: "dbz-fanz", name: "Sample", deck, shareCode: "n9nnil" });
    const extra = embedDeckImageMetadata(png, snapshot).length - png.length;
    console.log(`${size} unique cards: ${extra} metadata bytes`);
    assert.ok(extra < 10000);
  }
});
