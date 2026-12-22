import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AUTO_PILE, createTextImportIndex, matchTextImportCard, matchTextImportPile,
  parseDeckText, buildImportedTextDeck, resolveTextImportRow,
} from "./deckTextImport.mjs";

const sections = [
  { name: "Starting", criteria: { Type: ["Sensei", "Mastery", "Personality"] } },
  { name: "Sensei Deck", criteria: {} },
  { name: "Life Deck", criteria: { Type: ["Combat", "Drill", "Event"] } },
];
const defaultSection = "Life Deck";
const cards = [
  { id: "s", name: "North Kai Sensei", Type: "Sensei", Text: "A" },
  { id: "m", name: "Red Mastery", Type: "Mastery", Text: "B" },
  { id: "p1", name: "Blue Head Kick", Type: "Combat", Text: "Hit", Set: "Awakening", "Card Number": "7", Rarity: "Common", image: "a.png" },
  { id: "p2", name: "Blue Head Kick", Type: "Combat", Text: "Hit", Set: "OP Series", "Card Number": "P7", Rarity: "Promo", image: "b.png" },
  { id: "a", name: "Acquisition Drill", Type: "Drill", Text: "C" },
  { id: "d", name: "Android Reformation Drill", Type: "Drill", Text: "D" },
  { id: "g", name: "Goku’s Strike", Type: "Combat", Text: "E" },
  { id: "b1", name: "Buu - Dangerous", Type: "Personality", Text: "F", Set: "Judgement", "Card Number": "S67" },
  { id: "b2", name: "Buu - Dangerous", Type: "Personality", Text: "Different", Set: "Other", "Card Number": "22" },
  { id: "n", name: "7 Dragon Balls", Type: "Event", Text: "G" },
];
const idx = createTextImportIndex(cards);
const parse = text => parseDeckText(text, idx, sections, defaultSection);
const build = review => buildImportedTextDeck(review.rows, idx, review.headers, sections, defaultSection);

test("section aliases, mixed capitalization, typos and heading counts map to configured piles", () => {
  for (const label of ["sensei", "SenSei dECK", "Sensie", "Sensei Deck:", "Sensei Deck (3)", "**Sensei dECK**"]) {
    const rev = parse(label + "\n3 Acquisition Drill");
    assert.equal(rev.headers[0].pile, "Sensei Deck", label);
    assert.equal(build(rev).deck.a.group["Sensei Deck"], 3, label);
  }
  assert.equal(matchTextImportPile("sideboard", sections, defaultSection).pile, "");
  assert.equal(matchTextImportPile("main deck", sections, defaultSection).pile, "Life Deck");
});

test("default type assignment places the Sensei card itself in Starting", () => {
  const rev = parse("North Kai Sensei\nRed Mastery\n2 Acquisition Drill");
  assert.deepEqual(build(rev).deck.s.group, { Starting: 1 });
  assert.deepEqual(build(rev).deck.m.group, { Starting: 1 });
  assert.deepEqual(build(rev).deck.a.group, { "Life Deck": 2 });
});

test("nested Markdown type headings preserve Starting, and repeated IDs keep each pile allocation", () => {
  const rev = parse("**Starting**\n**Sensei**\nNorth Kai Sensei\n**Sensei Deck**\n2 Acquisition Drill\n**Life Deck**\n3 Acquisition Drill\nAcquisition Drill");
  const deck = build(rev).deck;
  assert.deepEqual(deck.s.group, { Starting: 1 });
  assert.deepEqual(deck.a, { count: 6, group: { "Sensei Deck": 2, "Life Deck": 4 }, tags: [] });
});

test("all quantity conventions and exact numeric-leading card names", () => {
  const review = parse("3 Blue Head Kick\n3x Blue Head Kick\nx3 Blue Head Kick\nBlue Head Kick x3\nBlue Head Kick (3)\nBlue Head Kick\n- 3 [[Blue Head Kick]]\n7 Dragon Balls");
  assert.equal(build(review).deck.p1.count, 19);
  assert.equal(build(review).deck.n.count, 1);
});

test("equivalent printings choose non-promo, while distinct gameplay is unresolved", () => {
  assert.equal(matchTextImportCard(idx, "Blue Head Kick").selectedId, "p1");
  assert.equal(matchTextImportCard(idx, "Blue Head Kick").candidates.length, 2);
  const match = matchTextImportCard(idx, "Buu Dangerous");
  assert.deepEqual(match.candidates, ["b1", "b2"]);
  assert.equal(match.selectedId, "");
});

test("explicit set/card number and GUID match; conflicting references require review", () => {
  assert.equal(matchTextImportCard(idx, "Awakening 7").selectedId, "p1");
  assert.equal(matchTextImportCard(idx, "Blue Head Kick [OP Series P7]").selectedId, "p2");
  assert.equal(matchTextImportCard(idx, "[OP Series P7] Blue Head Kick").selectedId, "p2");
  assert.equal(matchTextImportCard(idx, "p2").selectedId, "p2");
  const conflict = matchTextImportCard(idx, "Acquisition Drill [OP Series P7]");
  assert.equal(conflict.selectedId, "");
  assert.ok(conflict.candidates.includes("p2"));
});

test("card fuzzy matches are suggestions only while punctuation/case differences match automatically", () => {
  assert.equal(matchTextImportCard(idx, "GOKU'S STRIKE").selectedId, "g");
  const match = matchTextImportCard(idx, "Android Reformtion Drill");
  assert.equal(match.selectedId, "");
  assert.equal(match.candidates[0], "d");
  assert.equal(matchTextImportCard(idx, "Acquisition").selectedId, "");
});

test("unavailable pile blocks import until the user resolves the header", () => {
  const review = parse("Sideboard\n3 Acquisition Drill");
  assert.equal(build(review).unresolved, 1);
  assert.equal(build(review).quantity, 0);
  review.headers[0].pile = AUTO_PILE;
  assert.equal(build(review).deck.a.group["Life Deck"], 3);
});

test("unknown cards and invalid quantities stay visible until manually resolved or skipped", () => {
  const review = parse("0 Acquisition Drill\n1 A totally unknown card\n3 Android Reformtion Drill");
  assert.equal(build(review).unresolved, 3);
  review.rows[0].qty = 2;
  review.rows[1].skip = true;
  review.rows[2].selectedId = "d";
  assert.equal(build(review).unresolved, 0);
  assert.equal(build(review).skipped, 1);
  assert.equal(build(review).quantity, 5);
});

test("manual selection and pile override work independently of header", () => {
  const review = parse("**Not a real pile:**\n1 Acquisition Drill");
  const row = review.rows[0];
  assert.equal(resolveTextImportRow(row, idx, review.headers, sections, defaultSection).ready, false);
  row.pileOverride = "Starting";
  assert.equal(build(review).deck.a.group.Starting, 1);
});

test("Markdown code blocks, type headings, explicit deck name, and totals are recognized", () => {
  const review = parse("```\nDeck Name: Old Deck\n**Starting**\n**Mastery**\n1 Red Mastery\n**Life Deck**\n**Drill**\n2 Acquisition Drill\nTotal: 3\n```");
  assert.equal(review.name, "Old Deck");
  assert.equal(build(review).quantity, 3);
  assert.equal(review.rows.length, 2);
});

test("unbounded quantities are rejected and no invalid piles are manufactured", () => {
  const review = parse("100001 Acquisition Drill");
  assert.equal(build(review).unresolved, 1);
  assert.throws(() => parseDeckText("3 Acquisition Drill", idx, sections, "Not configured"));
});

test("Discord shortcodes, custom emoji, Unicode emoji, and invisible spacer lines are ignored", () => {
  const review = parse([
    ":Attack: 3x Blue Head Kick",
    ":Instant: 1x :Block: Goku's Strike",
    "<:Attack:123456789012345678> 2 Acquisition Drill",
    "2x <a:Block:123456789012345678> Acquisition Drill",
    "⚔️ 🛡️ 3x [[Blue Head Kick]]",
    "1x 👨‍👩‍👧‍👦 Goku's Strike",
    "🇺🇸 1️⃣ 1x Red Mastery",
    "> - :Block: 1x Acquisition Drill",
    "\u200b",
    "\u2060",
  ].join("\n"));
  assert.equal(review.rows.length, 8);
  const result = build(review);
  assert.equal(result.unresolved, 0);
  assert.equal(result.quantity, 14);
  assert.equal(result.deck.p1.count, 6);
  assert.equal(result.deck.g.count, 2);
  assert.equal(result.deck.a.count, 5);
  assert.equal(result.deck.m.count, 1);
});

test("Discord emoji can decorate section headings without changing their matching", () => {
  const review = parse("🛡️ :section: SenSei dECK (3)\n:Block: 3x Acquisition Drill");
  assert.equal(review.headers[0].pile, "Sensei Deck");
  assert.equal(build(review).deck.a.group["Sensei Deck"], 3);
});

test("counted type headings after a completed Starting pile use automatic placement", () => {
  const review = parse("Starting (2)\nMastery (1)\n1x Red Mastery\nPersonality (1)\n1x Buu - Dangerous [Judgement S67]\nEvent (1)\n1x 7 Dragon Balls\nDrill (2)\n:Block: 2x Acquisition Drill");
  assert.equal(review.rows.length, 4);
  const result = build(review);
  assert.equal(result.unresolved, 0);
  assert.equal(result.quantity, 5);
  assert.deepEqual(result.deck.m.group, { Starting: 1 });
  assert.deepEqual(result.deck.b1.group, { Starting: 1 });
  assert.deepEqual(result.deck.n.group, { "Life Deck": 1 });
  assert.deepEqual(result.deck.a.group, { "Life Deck": 2 });
});

test("type headings inside an unfinished explicitly counted Sensei pile keep that pile", () => {
  const review = parse("Sensei Deck (3)\nDrill (2)\n2x Acquisition Drill\nEvent (1)\n1x 7 Dragon Balls\nLife Deck (2)\nDrill (2)\n2x Acquisition Drill");
  const result = build(review);
  assert.equal(result.unresolved, 0);
  assert.deepEqual(result.deck.a.group, { "Sensei Deck": 2, "Life Deck": 2 });
  assert.deepEqual(result.deck.n.group, { "Sensei Deck": 1 });
});
