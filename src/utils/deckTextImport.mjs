import { getSectionForCard, isValidPile } from "./deckPileActions.mjs";

const MAX_QUANTITY = 100000;
const MAX_TEXT_LENGTH = 200000;
export const AUTO_PILE = "__auto__";

export function normalizeImportName(value) {
  return String(value ?? "").normalize("NFKD").replace(/\p{M}/gu, "")
    .toLowerCase().replace(/['’‘`]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

const literalName = value => String(value ?? "").normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
const safeKey = value => typeof value === "string" && value !== "" && !["__proto__", "constructor", "prototype"].includes(value);
const validQuantity = value => Number.isSafeInteger(value) && value > 0 && value <= MAX_QUANTITY;
const unique = values => [...new Set(values.filter(Boolean))];
const cardName = (card, settings) => String(card?.[settings?.deckTextExport?.defaults?.nameProperty || "Card Name"] || card?.name || card?.Name || card?.id || "");
const cardSet = card => String(card?.Set || card?.["Set Name"] || card?.set || "");
const cardNumber = card => String(card?.["Card Number"] ?? card?.cardNumber ?? card?.Number ?? "");
export const describeImportCard = (card, settings) => [cardName(card, settings), [cardSet(card), cardNumber(card)].filter(Boolean).join(" ")].filter(Boolean).join(" — ");

function editDistance(a, b, limit = Infinity) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let prevPrev = null;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        cur[j] = Math.min(cur[j], prevPrev[j - 2] + 1);
      }
    }
    prevPrev = prev;
    prev = cur;
  }
  return prev[b.length];
}

const printingFields = new Set(["id", "name", "Name", "Card Name", "image", "backimage", "unfoldimage",
  "Grid Image", "Set", "Set Name", "set", "set_id", "Card Number", "cardNumber", "Number", "Rarity",
  "index", "Artist", "Illustrator", "Flavor Text", "Flavour Text"]);
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value !== null && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  return value;
}
// Be conservative: unknown or different gameplay fields require user review.
function gameplayFingerprint(card) {
  return JSON.stringify(stable(Object.fromEntries(Object.entries(card).filter(([key]) => !printingFields.has(key)))));
}

function addIndex(map, key, id) {
  if (!key) return;
  if (!map.has(key)) map.set(key, []);
  if (!map.get(key).includes(id)) map.get(key).push(id);
}

export function createTextImportIndex(cards, settings = {}) {
  const byId = new Map(), literal = new Map(), normalized = new Map(), setNumber = new Map();
  const byNumber = new Map(), bySet = new Map(), records = [];
  for (const card of cards || []) {
    const id = String(card?.id ?? "");
    if (!safeKey(id) || byId.has(id)) continue;
    byId.set(id, card);
    const baseName = cardName(card, settings);
    const subtitle = typeof card.Subtitle === "string" ? card.Subtitle.trim() : "";
    const names = unique([baseName, card.name, card.Name, card["Card Name"], subtitle && baseName && !normalizeImportName(baseName).endsWith(normalizeImportName(subtitle)) ? baseName + " - " + subtitle : ""]);
    const normalizedNames = unique(names.map(normalizeImportName));
    for (const name of names) addIndex(literal, literalName(name), id);
    for (const name of normalizedNames) addIndex(normalized, name, id);
    const set = normalizeImportName(cardSet(card));
    const number = normalizeImportName(cardNumber(card));
    if (set && number) addIndex(setNumber, set + " " + number, id);
    if (number) addIndex(byNumber, number, id);
    if (set) addIndex(bySet, set, id);
    records.push({ id, names: normalizedNames, set, number });
  }
  return { byId, literal, normalized, setNumber, byNumber, bySet, records, settings };
}

function exactNameIds(index, query) {
  const literal = index.literal.get(literalName(query)) || [];
  const normalized = index.normalized.get(normalizeImportName(query)) || [];
  // Do not hide alternate printings merely because their punctuation differs.
  return unique([...literal, ...normalized]);
}

function isPromo(card) {
  return /\b(promo(?:tional)?s?\b|op series\b|organized play\b)/i.test(cardSet(card) + " " + (card.Rarity || ""));
}

function chooseExact(index, ids, reason) {
  if (ids.length === 1) return { selectedId: ids[0], candidates: ids, reason };
  if (ids.length > 1) {
    const cards = ids.map(id => index.byId.get(id));
    if (cards.every(card => gameplayFingerprint(card) === gameplayFingerprint(cards[0]))) {
      const selectedId = ids.find(id => !isPromo(index.byId.get(id))) || ids[0];
      return { selectedId, candidates: ids, reason: "Equivalent printings" };
    }
    return { selectedId: "", candidates: ids, reason: "Multiple matching cards" };
  }
  return null;
}

export function searchTextImportCards(index, query, limit = 25) {
  const key = normalizeImportName(query);
  if (!key) return [];
  const exact = unique([index.byId.has(query.trim()) ? query.trim() : "", ...exactNameIds(index, query),
    ...(index.setNumber.get(key) || []), ...(index.byNumber.get(key) || [])]);
  const seen = new Set(exact);
  const ranked = [];
  const limitDistance = Math.min(4, Math.max(1, Math.floor(key.length * 0.22)));
  for (const record of index.records) {
    if (seen.has(record.id)) continue;
    let score = Infinity;
    for (const name of record.names) {
      if (name.includes(key)) score = Math.min(score, 0.5 + (name.length - key.length) / Math.max(name.length, 1));
      else if (key.length >= 4 && key.includes(name)) score = Math.min(score, 1.5 + (key.length - name.length) / key.length);
      else if (key.length >= 4) {
        const distance = editDistance(key, name, limitDistance);
        if (distance <= limitDistance) score = Math.min(score, 2 + distance / Math.max(key.length, name.length));
      }
    }
    if (Number.isFinite(score)) ranked.push({ id: record.id, score });
  }
  ranked.sort((a, b) => a.score - b.score);
  return [...exact, ...ranked.map(item => item.id)].slice(0, Math.max(limit, exact.length));
}

// Discord can copy emoji as shortcodes, custom emoji markup, or Unicode.
// Strip decorations at the start, never punctuation inside a card name.
const emojiPrefix = /^(?:\s*(?:<a?:[\w+-]+:\d+>|:[\w+-]+:|[0-9#*]\uFE0F?\u20E3|\p{Regional_Indicator}{1,2}|\p{Extended_Pictographic}[\uFE0E\uFE0F]?\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}[\uFE0E\uFE0F]?\p{Emoji_Modifier}?)*(?:[\u{E0020}-\u{E007F}]+)?))+/u;
function stripEmojiPrefix(value) {
  return value.replace(/[\u200B\u2060\uFEFF]/g, "").trim().replace(emojiPrefix, "").trim();
}

function stripCardMarkup(text) {
  return stripEmojiPrefix(stripEmojiPrefix(text).replace(/^\[\[(.+)\]\]$/, "$1").replace(/^\*\*(.+)\*\*$/, "$1"));
}

export function matchTextImportCard(index, raw) {
  const query = stripCardMarkup(raw);
  const key = normalizeImportName(query);
  if (index.byId.has(query)) return chooseExact(index, [query], "Card ID");
  const direct = exactNameIds(index, query);
  if (direct.length) return chooseExact(index, direct, "Exact name");
  const numberMatch = index.setNumber.get(key) || [];
  if (numberMatch.length) return chooseExact(index, numberMatch, "Set and card number");

  // Explicit bracketed/parenthesized qualifiers must not be silently ignored.
  const qualified = query.match(/^(.+?)\s*[\[(]([^\])]+)[\])]$/) || query.match(/^\[([^\]]+)\]\s*(.+)$/)?.map((part, i, match) => i === 1 ? match[2] : i === 2 ? match[1] : part);
  if (qualified) {
    const [, name, qualifier] = qualified;
    const qualifierKey = normalizeImportName(qualifier);
    const qualifierIds = unique([...(index.setNumber.get(qualifierKey) || []), ...(index.bySet.get(qualifierKey) || []),
      ...(index.byNumber.get(qualifierKey) || [])]);
    if (qualifierIds.length) {
      const nameIds = exactNameIds(index, name);
      const matched = qualifierIds.filter(id => nameIds.includes(id));
      if (matched.length) return chooseExact(index, matched, "Name and set/card number");
      return { selectedId: "", candidates: unique([...qualifierIds, ...nameIds]).slice(0, 25), reason: "Name and printing reference disagree" };
    }
  }
  const matches = searchTextImportCards(index, query, 8);
  return { selectedId: "", candidates: matches, reason: matches.length ? "Possible matches" : "Card not found" };
}

const pileAliasGroups = [
  ["starting", "start", "starting cards", "starting deck", "starting pile", "starting characters", "starting personalities"],
  ["sensei", "sensei deck", "sensei pile"],
  ["life", "life deck", "main", "main deck", "deck", "main pile"],
  ["sideboard", "side board", "side deck", "side", "sideboard deck"],
  ["extra deck", "extra"],
  ["reserve", "reserves", "reserve deck"],
];

function pileVariants(name) {
  const normalized = normalizeImportName(name);
  const base = normalized.replace(/\s+(?:deck|pile|section|cards)$/, "");
  const family = pileAliasGroups.find(group => group.includes(normalized));
  return unique([normalized, base, ...(family || [])]);
}

export function matchTextImportPile(value, sections, defaultSection) {
  const key = normalizeImportName(value);
  if (!key) return null;
  const names = (sections || []).map(section => section.name);
  const exact = names.filter(name => normalizeImportName(name) === key);
  if (exact.length === 1) return { pile: exact[0], reason: "Exact heading" };
  const alias = names.filter(name => pileVariants(name).includes(key));
  if (alias.length === 1) return { pile: alias[0], reason: "Heading alias" };
  if (["main", "main deck", "deck"].includes(key) && isValidPile(sections, defaultSection)) {
    return { pile: defaultSection, reason: "Default pile" };
  }
  if (exact.length > 1 || alias.length > 1) return { pile: "", reason: "Ambiguous heading" };
  // Bound fuzzy matches, especially for one-word headers, to avoid turning
  // unrelated card names into section headings.
  if (key.length >= 4) {
    const limit = Math.min(2, Math.max(1, Math.floor(key.length / 5)));
    const ranks = names.map(name => ({
      name, distance: Math.min(...pileVariants(name).map(alias => editDistance(key, alias, limit))),
    })).filter(item => item.distance <= limit).sort((a, b) => a.distance - b.distance);
    if (ranks.length && (ranks.length === 1 || ranks[0].distance < ranks[1].distance)) return { pile: ranks[0].name, reason: "Fuzzy heading" };
    if (ranks.length) return { pile: "", reason: "Ambiguous heading" };
  }
  if (pileAliasGroups.some(group => group.includes(key))) return { pile: "", reason: "Pile not configured for this game" };
  return null;
}

function getTypeHeadings(index) {
  const config = index.settings?.deckTextExport || {};
  const property = config.defaults?.typeProperty || "Type";
  const types = new Set(["personality", "other"]);
  for (const card of index.byId.values()) {
    const type = card[property];
    if (typeof type === "string") types.add(normalizeImportName(type));
  }
  for (const area of config.layout || []) {
    if (area.name) types.add(normalizeImportName(area.name));
    for (const section of area.sections || []) {
      for (const type of section.typeOrder || []) {
        types.add(normalizeImportName(type.type));
        for (const match of type.matchTypes || []) types.add(normalizeImportName(match));
      }
    }
  }
  return types;
}

function stripLineMarkup(value) {
  return stripEmojiPrefix(stripEmojiPrefix(value).replace(/^(?:>\s*)+/, "").replace(/^[-*•]\s+/, "").replace(/^\d+\.\s+/, ""));
}

function quantityAndName(value, index) {
  const cleaned = stripCardMarkup(value);
  if (index.byId.has(cleaned) || exactNameIds(index, cleaned).length || index.setNumber.has(normalizeImportName(cleaned))) {
    return { qty: 1, query: cleaned, explicit: false };
  }
  let match = cleaned.match(/^x\s*(-?\d+)\s+(.+)$/i) || cleaned.match(/^(-?\d+)\s*[x×]\s*(.+)$/i) || cleaned.match(/^(-?\d+)\s+(.+)$/);
  if (match) return { qty: Number(match[1]), query: stripCardMarkup(match[2]), explicit: true };
  match = cleaned.match(/^(.+?)\s+[x×]\s*(-?\d+)$/i) || cleaned.match(/^(.+?)\s*\((-?\d+)\)$/);
  if (match) return { qty: Number(match[2]), query: stripCardMarkup(match[1]), explicit: true };
  return { qty: 1, query: cleaned, explicit: false };
}

function headingBase(value) {
  return value.replace(/^#{1,6}\s+/, "").replace(/^\*\*(.*?)\*\*\s*$/, "$1")
    .replace(/^__(.*?)__\s*$/, "$1").replace(/:\s*$/, "").trim()
    .replace(/\s*[(\[]\d+(?:\s+cards?)?[)\]]\s*$/i, "").replace(/\s*:\s*\d+(?:\s+cards?)?$/i, "").trim();
}

function headingCount(value) {
  const cleaned = value.replace(/(?:\*\*|__)\s*$/, "").trim();
  const match = cleaned.match(/(?:\s*[(\[](\d+)(?:\s+cards?)?[)\]]|\s*:\s*(\d+)(?:\s+cards?)?)$/i);
  return match ? Number(match[1] ?? match[2]) : null;
}

export function parseDeckText(text, index, sections, defaultSection) {
  if (typeof text !== "string" || text.length > MAX_TEXT_LENGTH) throw new Error("Deck list is too long.");
  if (!sections?.length || !isValidPile(sections, defaultSection)) throw new Error("Deck piles have not loaded or have no valid default.");
  const rows = [], headers = [], ignored = [];
  const types = getTypeHeadings(index);
  let headerId = null, name = "", pileTotal = null, pileQuantity = 0;
  for (const [indexOfLine, original] of text.split(/\r\n|\n|\r/).entries()) {
    const line = indexOfLine + 1;
    const raw = stripLineMarkup(original);
    if (!raw || /^```/.test(raw)) continue;
    const deckName = raw.match(/^(?:deck name|deck title|name)\s*:\s*(.+)$/i);
    if (deckName) { name = deckName[1]; ignored.push({line, raw, reason: "Deck name"}); continue; }
    if (/^(?:total(?: cards)?|cards)\s*:\s*\d+$/i.test(raw) || /^\d+\s+cards?$/i.test(raw)) {
      ignored.push({line, raw, reason: "Card total"}); continue;
    }
    const explicitHeading = /^(?:#{1,6}\s+|\*\*.+\*\*$|__.+__$)/.test(raw) || /:\s*$/.test(raw);
    const base = headingBase(raw);
    const headingKey = normalizeImportName(base);
    const parsed = quantityAndName(raw, index);
    const exactCard = exactNameIds(index, stripCardMarkup(raw)).length || index.byId.has(stripCardMarkup(raw));
    const pile = !exactCard ? matchTextImportPile(base, sections, defaultSection) : null;
    const currentHeader = headers.find(header => header.id === headerId);
    // In our Markdown text exporter a type heading under an established pile
    // (e.g. **Sensei** under **Starting**) is not a new pile.
    const nestedType = explicitHeading && currentHeader?.pile && types.has(headingKey) &&
      pile?.reason === "Heading alias" && normalizeImportName(currentHeader.pile) !== headingKey &&
      sections.find(section => section.name === currentHeader.pile)?.criteria &&
      Object.values(sections.find(section => section.name === currentHeader.pile).criteria).flat().some(value => normalizeImportName(value) === headingKey);
    const isTypeHeading = types.has(headingKey);
    const noQuantityOrHeadingTotal = !parsed.explicit || (base !== raw && (pile || isTypeHeading) && !/^[-+]?\d+\s/.test(raw));
    if (!exactCard && noQuantityOrHeadingTotal && pile && !nestedType) {
      headerId = String(line);
      pileTotal = headingCount(raw);
      pileQuantity = 0;
      headers.push({ id: headerId, line, raw, pile: pile.pile, reason: pile.reason });
      continue;
    }
    if (!exactCard && noQuantityOrHeadingTotal && isTypeHeading) {
      // A completed counted pile followed by a type heading starts an
      // automatically assigned section (e.g. Starting (5), Event (17)).
      if (pileTotal !== null && pileQuantity >= pileTotal) {
        headerId = null;
        pileTotal = null;
        pileQuantity = 0;
      }
      ignored.push({line, raw, reason: "Card type/header"}); continue;
    }
    const match = matchTextImportCard(index, parsed.query);
    if (!exactCard && !parsed.explicit && explicitHeading && !match.selectedId && !match.candidates.length) {
      headerId = String(line);
      pileTotal = headingCount(raw);
      pileQuantity = 0;
      headers.push({ id: headerId, line, raw, pile: "", reason: "Unrecognized heading" });
      continue;
    }
    rows.push({ id: String(line), line, raw, query: parsed.query, qty: parsed.qty,
      ...match, headerId, pileOverride: "", skip: false });
    if (validQuantity(parsed.qty)) pileQuantity += parsed.qty;
  }
  return { rows, headers, name, ignored };
}

export function resolveTextImportRow(row, index, headers, sections, defaultSection) {
  const card = index.byId.get(row.selectedId);
  const heading = headers.find(header => header.id === row.headerId);
  const requested = row.pileOverride || (heading ? heading.pile : AUTO_PILE);
  const pile = requested === AUTO_PILE ? getSectionForCard(card, sections, defaultSection) : requested;
  const ready = !!card && validQuantity(row.qty) && isValidPile(sections, pile);
  return { card, pile, ready };
}

export function buildImportedTextDeck(rows, index, headers, sections, defaultSection) {
  const deck = Object.create(null);
  let quantity = 0, skipped = 0, unresolved = 0;
  for (const row of rows) {
    if (row.skip) { skipped += 1; continue; }
    const { pile, ready } = resolveTextImportRow(row, index, headers, sections, defaultSection);
    if (!ready || !safeKey(pile)) { unresolved += 1; continue; }
    if (!deck[row.selectedId]) deck[row.selectedId] = { count: 0, group: {}, tags: [] };
    const entry = deck[row.selectedId];
    entry.count += row.qty;
    entry.group[pile] = (entry.group[pile] || 0) + row.qty;
    quantity += row.qty;
  }
  return { deck: { ...deck }, quantity, skipped, unresolved, tooLarge: quantity > MAX_QUANTITY };
}
