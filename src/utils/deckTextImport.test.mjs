import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AUTO_PILE, createTextImportIndex, matchTextImportCard, matchTextImportPile,
  parseDeckText, buildImportedTextDeck, resolveTextImportRow, getTextImportReviewIssues, searchTextImportCards, getTextImportOutcome,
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
  assert.deepEqual(new Set(match.candidates), new Set(["b1", "b2"]));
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

test("latest numbered set wins for printings with small rules wording differences", () => {
  const variants = [
    { id: "new", name: "Test Card", Set: "Super", Type: "Event", Text: "Look at your opponent's hand and choose a card. Your opponent shuffles that card into their Life Deck.", "Card Number": "P37", Rarity: "Promo" },
    { id: "old", name: "Test Card", Set: "Premiere", Type: "Event", Text: "Look at your opponent's hand and choose a card. Your opponent shuffles that card into his Life Deck.", "Card Number": "R150" },
    { id: "middle", name: "Test Card", Set: "Awakening", Type: "Event", Text: "Look at your opponent's hand and chose a card. Your opponent shuffles that card into his or her Life Deck.", "Card Number": "S31" },
  ];
  const files = { new: "Set_16_Super.json", old: "Set_1_Premiere.json", middle: "Set_7_Awakening.json" };
  const index = createTextImportIndex([variants[2], variants[0], variants[1]], {}, card => files[card.id]);
  const match = matchTextImportCard(index, "Test Card");
  assert.equal(match.selectedId, "new");
  assert.deepEqual(match.candidates, ["new", "middle", "old"]);
  assert.equal(matchTextImportCard(index, "Test Card [Premiere R150]").selectedId, "old");
  const divergent = createTextImportIndex([...variants, { id: "different", name: "Test Card", Set: "Set 19", Type: "Event", Text: "Raise your anger by two. Draw three cards and banish the bottom card of your discard pile." }], {}, card => files[card.id]);
  assert.equal(matchTextImportCard(divergent, "Test Card").selectedId, "");
});

test("numbered set names and explicit release metadata also rank printings", () => {
  const older = { id: "a", name: "Test", Set: "Set 9 Legends", Text: "Draw one card." };
  const newer = { id: "b", name: "Test", Set: "Set 19 Judgement", Text: "Draw one card." };
  assert.equal(matchTextImportCard(createTextImportIndex([newer, older]), "Test").selectedId, "b");
  const dated = [{ ...older, Set: "Z", releaseDate: "2020-01-01" }, { ...newer, Set: "A", releaseDate: "2025-01-01" }];
  assert.equal(matchTextImportCard(createTextImportIndex(dated), "Test").selectedId, "b");
  assert.equal(matchTextImportCard(createTextImportIndex([{ ...older, Set: "Z" }, { ...newer, Set: "A" }], { deckTextImport: { setOrder: ["Z", "A"] } }), "Test").selectedId, "b");
});

test("different subtitles and substantially different short texts require a user selection", () => {
  const versions = [{ id: "one", name: "Hero", Subtitle: "First", Set: "Set 1", Text: "Draw one card." }, { id: "two", name: "Hero", Subtitle: "Second", Set: "Set 2", Text: "Draw one card." }];
  assert.equal(matchTextImportCard(createTextImportIndex(versions), "Hero").selectedId, "");
  const different = versions.map((c, i) => ({ ...c, Subtitle: "", Text: i ? "Banish two drills." : "Draw one card." }));
  assert.equal(matchTextImportCard(createTextImportIndex(different), "Hero").selectedId, "");
});

test("a bare or Markdown deck title followed by a grouping is retained as the deck name", () => {
  for (const title of ["My Dragon Deck", "**My Dragon Deck**", "# My Dragon Deck"]) {
    const review = parse(title + "\nStarting (1)\n1x Red Mastery\nEvent (1)\n1x 7 Dragon Balls");
    assert.equal(review.name, "My Dragon Deck");
    assert.equal(review.rows.length, 2);
    assert.deepEqual(build(review).deck.n.group, { "Life Deck": 1 });
  }
  assert.equal(parse("My Deck\n\n2 Acquisition Drill").name, "My Deck");
  assert.equal(parse("Unknown card\n2 Acquisition Drill").rows[0].query, "Unknown card");
  assert.equal(parse("Red Mastery\nLife Deck\n2 Acquisition Drill").rows[0].selectedId, "m");
});

test("dynamic type headings accept counts, plural forms, markup and typos", () => {
  const custom = createTextImportIndex([
    { id: "first", name: "First Card", Type: "Leader" },
    { id: "second", name: "Second Card", Type: "Astral Tactics" },
    { id: "third", name: "Third Card", Type: "Artifact" },
  ]);
  const piles = [{ name: "Starting", criteria: { Type: ["Leader"] } }, { name: "Main Deck", criteria: { Type: ["Astral Tactics", "Artifact"] } }];
  const review = parseDeckText("Awesome deck\nStarting\n1 First Card\n**Astral Tactcs** (2)\n2 Second Card\nArtifacts: 3\n3 Third Card", custom, piles, "Main Deck");
  assert.equal(review.name, "Awesome deck");
  assert.equal(review.rows.length, 3);
  assert.equal(review.ignored.filter(item => item.reason === "Card type/header").length, 2);
  const result = buildImportedTextDeck(review.rows, custom, review.headers, piles, "Main Deck");
  assert.equal(result.unresolved, 0);
  assert.deepEqual(result.deck.first.group, { Starting: 1 });
  assert.deepEqual(result.deck.second.group, { "Main Deck": 2 });
  assert.deepEqual(result.deck.third.group, { "Main Deck": 3 });
});

test("an exact card name with a trailing quantity takes precedence over a near type heading", () => {
  const custom = createTextImportIndex([{ id: "x", name: "Artifacts", Type: "Artifact" }]);
  const review = parseDeckText("Artifacts (3)", custom, sections, defaultSection);
  assert.equal(review.rows.length, 1);
  assert.equal(review.rows[0].qty, 3);
  assert.equal(review.rows[0].selectedId, "x");
});

test("substantially overlapping clauses can move around between printings", () => {
  const index = createTextImportIndex([
    { id: "old", name: "Test Blast", Set: "Set 2", Text: "ENDURANCE 3. Energy attack costing 3 stages. DAMAGE: 6 life cards. Raise your anger 1 level. You may lower your anger 3 levels. If you do your opponent cannot play Events this combat." },
    { id: "new", name: "Test Blast", Set: "Set 14", Text: "3: Energy attack. Raise your anger 1. You may lower your anger 3. If you do, your opponent cannot play Events this combat. DAMAGE: 6 life cards." },
  ]);
  assert.equal(matchTextImportCard(index, "Test Blast").selectedId, "new");
});

test("review contains no matched cards, headings, or recognized non-card lines", () => {
  const review = parse("Sample Deck\nStarting (1)\n1 Red Mastery\nLife Deck\nCombat (3)\n3 Blue Head Kick");
  const items = getTextImportReviewIssues(review, idx, sections, defaultSection);
  assert.deepEqual(items, { pending: [], headings: [] });
  assert.equal(build(review).quantity, 4);
  assert.equal(build(review).deck.p1.count, 3);
  assert.ok(review.ignored.length > 0);
});

test("review shows only actionable rows and referenced unresolved headings", () => {
  const review = parse("Life Deck\n3 Blue Head Kick\n0 Acquisition Drill\n1 Android Reformtion Drill\nSideboard\n2 Acquisition Drill\n1 Goku’s Strike");
  const issues = () => getTextImportReviewIssues(review, idx, sections, defaultSection);
  assert.deepEqual(issues().pending.map(row => row.query), ["Acquisition Drill", "Android Reformtion Drill", "Acquisition Drill", "Goku’s Strike"]);
  assert.equal(issues().headings.length, 1);
  assert.equal(issues().headings[0].raw, "Sideboard");
  assert.equal(issues().headings[0].affectedLines, 2);
  const invalidQuantity = resolveTextImportRow(review.rows[1], idx, review.headers, sections, defaultSection);
  assert.deepEqual([invalidQuantity.needsQuantity, invalidQuantity.needsCard, invalidQuantity.needsPile], [true, false, false]);
  review.rows[1].qty = 12;
  review.rows[2].selectedId = "d";
  review.rows[3].pileOverride = AUTO_PILE;
  assert.equal(issues().headings[0].affectedLines, 1);
  review.rows[4].skip = true;
  assert.deepEqual(issues(), { pending: [], headings: [] });
  assert.equal(build(review).quantity, 18);
  assert.equal(build(review).skipped, 1);
});

test("changing an unresolved heading clears dependent rows from review immediately", () => {
  const review = parse("Sideboard\n3 Acquisition Drill\n1 Red Mastery");
  assert.equal(getTextImportReviewIssues(review, idx, sections, defaultSection).pending.length, 2);
  review.headers[0].pile = AUTO_PILE;
  assert.deepEqual(getTextImportReviewIssues(review, idx, sections, defaultSection), { pending: [], headings: [] });
  assert.equal(build(review).quantity, 4);
});

test("manual search returns partial names and set/card numbers, and selecting a result resolves the line", () => {
  const review = parse("2x no such card");
  assert.equal(getTextImportReviewIssues(review, idx, sections, defaultSection).pending.length, 1);
  assert.deepEqual(searchTextImportCards(idx, "ughzzzzzzqq"), []);
  assert.ok(searchTextImportCards(idx, "Head Kick").includes("p1"));
  assert.ok(searchTextImportCards(idx, "Head Kick").includes("p2"));
  const results = searchTextImportCards(idx, "OP Series P7");
  assert.equal(results[0], "p2");
  review.rows[0].selectedId = results[0];
  assert.deepEqual(getTextImportReviewIssues(review, idx, sections, defaultSection), { pending: [], headings: [] });
  assert.equal(build(review).deck.p2.count, 2);
});

test("complete lists can import immediately without a review or deck name", () => {
  const review = parse("Example Deck\nLife Deck (3)\n3 Blue Head Kick");
  assert.equal(review.name, "Example Deck");
  const outcome = getTextImportOutcome(review, idx, sections, defaultSection);
  assert.equal(outcome.status, "import");
  assert.equal(outcome.deck.p1.count, 3);
  assert.equal(Object.hasOwn(outcome, "name"), false);
});

test("import waits until the last unresolved card or pile is corrected", () => {
  const review = parse("Sideboard\n2 Blue Head Kick\n1 Android Reformtion Drill");
  const outcome = () => getTextImportOutcome(review, idx, sections, defaultSection);
  assert.equal(outcome().status, "review");
  review.rows[1].selectedId = "d";
  assert.equal(outcome().status, "review");
  review.headers[0].pile = AUTO_PILE;
  assert.equal(outcome().status, "import");
  assert.equal(outcome().deck.p1.count, 2);
  assert.equal(outcome().deck.d.count, 1);
});

test("empty or over-limit completed lists never replace the current deck", () => {
  const review = parse("1 no such card");
  review.rows[0].skip = true;
  assert.equal(getTextImportOutcome(review, idx, sections, defaultSection).status, "error");
  assert.equal(getTextImportOutcome(parse("100000 Blue Head Kick\n1 Acquisition Drill"), idx, sections, defaultSection).status, "error");
});

test("explicitly skipping only an unresolved line completes the remaining import", () => {
  const review = parse("3 Blue Head Kick\n2 no such card");
  assert.equal(getTextImportOutcome(review, idx, sections, defaultSection).status, "review");
  review.rows[1].skip = true;
  const outcome = getTextImportOutcome(review, idx, sections, defaultSection);
  assert.equal(outcome.status, "import");
  assert.equal(outcome.deck.p1.count, 3);
});
