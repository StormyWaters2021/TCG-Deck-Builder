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

function fullCardName(card, settings) {
  const name = normalizeImportName(cardName(card, settings));
  const subtitle = normalizeImportName(card?.Subtitle ?? card?.subtitle);
  return subtitle && !name.endsWith(subtitle) ? name + " " + subtitle : name;
}

function rulesText(card, settings) {
  const properties = unique([settings?.deckTextImport?.rulesTextProperty, "Text", "Rules Text", "Card Text", "Rules", "text", "rulesText", "rules", "Oracle Text", "Ability", "Abilities"]);
  for (const property of properties) {
    const value = card?.[property];
    if (typeof value === "string" && value.trim()) return normalizeImportName(value);
  }
  return "";
}

function tokenOverlap(left, right) {
  const counts = new Map();
  for (const word of left) counts.set(word, (counts.get(word) || 0) + 1);
  let common = 0;
  for (const word of right) {
    const count = counts.get(word) || 0;
    if (count) {
      common++;
      counts.set(word, count - 1);
    }
  }
  return 2 * common / (left.length + right.length);
}

function similarRulesText(a, b, settings) {
  // Separate identities/levels are not alternate printings.
  for (const property of ["Type", "Level", "Main Personality"]) {
    const x = normalizeImportName(a?.[property]), y = normalizeImportName(b?.[property]);
    if (x && y && x !== y) return false;
  }
  const x = rulesText(a, settings), y = rulesText(b, settings);
  if (!x || !y) return !x && !y && gameplayFingerprint(a) === gameplayFingerprint(b);
  if (x === y) return true;
  const left = x.split(" "), right = y.split(" ");
  const longest = Math.max(left.length, right.length);
  // Minor word edits or insertions are allowed; short unrelated rules are not.
  if (longest >= 4) {
    const limit = Math.floor(longest * 0.30);
    if (editDistance(left, right, limit) <= limit) return true;
  }
  // Reprints often move damage, costs, or other clauses to different lines.
  // Require both substantial word overlap and shared adjacent word pairs.
  const pairs = words => words.slice(1).map((word, i) => words[i] + " " + word);
  if (longest >= 8 && tokenOverlap(left, right) >= 0.80 &&
    tokenOverlap(pairs(left), pairs(right)) >= 0.55) return true;
  // Catch OCR/typing differences within otherwise identical words.
  const length = Math.max(x.length, y.length);
  return length >= 12 && editDistance(x, y, Math.floor(length * 0.12)) <= Math.floor(length * 0.12);
}

function releaseRank(card, settings, sourceFile) {
  const filename = String(sourceFile || "").split("/").pop().replace(/\.json$/i, "");
  const keys = unique([filename, cardSet(card), card?.set_id].map(normalizeImportName));
  const order = settings?.deckTextImport?.setOrder;
  const configured = Array.isArray(order) ? order.findIndex(value => keys.includes(normalizeImportName(String(value).replace(/\.json$/i, "")))) : -1;
  // The data repository's set index is alphabetical, not chronological:
  // Set_19 comes before Set_2. Use numeric prefixes, not array position.
  // GUID filenames are deliberately excluded.
  const number = [filename, cardSet(card)].map(value => String(value).match(/^(?:set[ _-]*)?(\d+)(?=$|[ _-](?![0-9a-f]{4}-[0-9a-f]{4}-))/i)).find(Boolean);
  const date = ["Release Date", "releaseDate", "Set Release Date", "released_at"].map(key => card?.[key]).find(value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) && Number.isFinite(Date.parse(value)));
  return { configured, number: number ? Number(number[1]) : -1, date: date ? Date.parse(date) : -1, filename };
}

function sortPrintings(index, ids) {
  const records = ids.map(id => ({ id, card: index.byId.get(id), rank: index.releaseRanks.get(id) }));
  const allDated = records.every(item => item.rank.date >= 0);
  const hasNumber = records.some(item => item.rank.number >= 0);
  records.sort((a, b) => b.rank.configured - a.rank.configured ||
    (allDated ? b.rank.date - a.rank.date : hasNumber ? b.rank.number - a.rank.number : b.rank.date - a.rank.date) ||
    b.rank.number - a.rank.number || b.rank.date - a.rank.date ||
    Number(isPromo(a.card)) - Number(isPromo(b.card)) ||
    cardSet(b.card).localeCompare(cardSet(a.card), undefined, { numeric: true }) ||
    cardNumber(b.card).localeCompare(cardNumber(a.card), undefined, { numeric: true }) ||
    a.id.localeCompare(b.id));
  return records;
}

function addIndex(map, key, id) {
  if (!key) return;
  if (!map.has(key)) map.set(key, []);
  if (!map.get(key).includes(id)) map.get(key).push(id);
}

export function createTextImportIndex(cards, settings = {}, getSourceFile = () => "") {
  const byId = new Map(), literal = new Map(), normalized = new Map(), setNumber = new Map();
  const byNumber = new Map(), bySet = new Map(), records = [], releaseRanks = new Map();
  for (const card of cards || []) {
    const id = String(card?.id ?? "");
    if (!safeKey(id) || byId.has(id)) continue;
    byId.set(id, card);
    releaseRanks.set(id, releaseRank(card, settings, getSourceFile(card)));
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
  return { byId, literal, normalized, setNumber, byNumber, bySet, records, settings, releaseRanks };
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
    const sorted = sortPrintings(index, ids);
    const newest = sorted[0];
    const candidates = sorted.map(item => item.id);
    if (sorted.every(({ card }) => fullCardName(card, index.settings) === fullCardName(newest.card, index.settings) &&
      similarRulesText(card, newest.card, index.settings))) {
      const ranked = newest.rank.configured >= 0 || newest.rank.number >= 0 || newest.rank.date >= 0;
      return { selectedId: newest.id, candidates, reason: ranked ? "Latest known matching printing" : "Matching printing (release order unavailable)" };
    }
    return { selectedId: "", candidates, reason: "Multiple matching cards — different rules or identity" };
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

function getTypeHeadings(index, sections, defaultSection) {
  const config = index.settings?.deckTextExport || {};
  const property = config.defaults?.typeProperty || "Type";
  const types = new Map();
  function add(value, pile) {
    const key = normalizeImportName(value);
    if (!key) return;
    if (!types.has(key)) types.set(key, new Set());
    if (pile) types.get(key).add(pile);
  }
  for (const card of index.byId.values()) {
    for (const field of unique([property, "Type"])) {
      const values = Array.isArray(card[field]) ? card[field] : [card[field]];
      for (const value of values) if (typeof value === "string") add(value, getSectionForCard(card, sections, defaultSection));
    }
  }
  for (const section of sections) for (const field of unique([property, "Type"])) {
    const values = section.criteria?.[field];
    for (const value of Array.isArray(values) ? values : [values]) if (typeof value === "string") add(value, section.name);
  }
  for (const area of config.layout || []) {
    if (area.name) add(area.name);
    for (const section of area.sections || []) {
      for (const type of section.typeOrder || []) {
        add(type.type);
        for (const match of type.matchTypes || []) {
          add(match);
          const mapped = types.get(normalizeImportName(match));
          for (const pile of mapped || []) add(type.type, pile);
        }
      }
    }
  }
  for (const value of index.settings?.groupOrder || []) add(value);
  add("other");
  return types;
}

function matchTypeHeading(types, key, marked) {
  if (types.has(key)) return key;
  // Accept regular plurals and conservative typos on visibly marked headings.
  const plural = [...types.keys()].filter(type => key === type + "s" || key === type + "es" ||
    (type.endsWith("y") && key === type.slice(0, -1) + "ies"));
  if (plural.length === 1) return plural[0];
  if (!marked || key.length < 5) return "";
  const limit = Math.min(2, Math.max(1, Math.floor(key.length / 6)));
  const ranks = [...types.keys()].map(type => ({ type, distance: editDistance(key, type, limit) }))
    .filter(item => item.distance <= limit).sort((a, b) => a.distance - b.distance);
  return ranks.length && (ranks.length === 1 || ranks[0].distance < ranks[1].distance) ? ranks[0].type : "";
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
  return value.replace(/^#{1,6}\s+/, "").replace(/(?:\*\*|__)\s*$/, "").replace(/:\s*$/, "").trim()
    .replace(/\s*[(\[]\d+(?:\s+cards?)?[)\]]\s*$/i, "").replace(/\s*(?::|[-–—])\s*\d+(?:\s+cards?)?$/i, "")
    .replace(/^(?:\*\*|__)/, "").replace(/(?:\*\*|__)\s*$/, "").replace(/:\s*$/, "").trim();
}

function headingCount(value) {
  const cleaned = value.replace(/(?:\*\*|__)\s*$/, "").trim();
  const match = cleaned.match(/(?:\s*[(\[](\d+)(?:\s+cards?)?[)\]]|\s*(?::|[-–—])\s*(\d+)(?:\s+cards?)?)$/i);
  return match ? Number(match[1] ?? match[2]) : null;
}

export function parseDeckText(text, index, sections, defaultSection) {
  if (typeof text !== "string" || text.length > MAX_TEXT_LENGTH) throw new Error("Deck list is too long.");
  if (!sections?.length || !isValidPile(sections, defaultSection)) throw new Error("Deck piles have not loaded or have no valid default.");
  const rows = [], headers = [], ignored = [];
  const types = getTypeHeadings(index, sections, defaultSection);
  let headerId = null, name = "", pileTotal = null, pileQuantity = 0;
  const lines = text.split(/\r\n|\n|\r/).map((original, i) => ({ line: i + 1, raw: stripLineMarkup(original) }))
    .filter(item => item.raw && !/^```/.test(item.raw));
  for (const [position, { line, raw }] of lines.entries()) {
    const deckName = raw.match(/^(?:deck name|deck title|name)\s*:\s*(.+)$/i);
    if (deckName) { name = deckName[1]; ignored.push({line, raw, reason: "Deck name"}); continue; }
    if (/^(?:total(?: cards)?|cards)\s*:\s*\d+$/i.test(raw) || /^\d+\s+cards?$/i.test(raw)) {
      ignored.push({line, raw, reason: "Card total"}); continue;
    }
    const explicitHeading = /^(?:#{1,6}\s+|\*\*.+\*\*$|__.+__$)/.test(raw) || /:\s*$/.test(raw);
    const base = headingBase(raw);
    const headingKey = normalizeImportName(base);
    const count = headingCount(raw);
    const parsed = quantityAndName(raw, index);
    const exactCard = exactNameIds(index, stripCardMarkup(raw)).length || index.byId.has(stripCardMarkup(raw)) ||
      index.setNumber.has(normalizeImportName(stripCardMarkup(raw))) ||
      (parsed.explicit && (exactNameIds(index, parsed.query).length || index.byId.has(parsed.query) || index.setNumber.has(normalizeImportName(parsed.query))));
    const pile = !exactCard ? matchTextImportPile(base, sections, defaultSection) : null;
    const currentHeader = headers.find(header => header.id === headerId);
    const typeHeading = !exactCard ? matchTypeHeading(types, headingKey, count !== null || explicitHeading) : "";
    // In our Markdown text exporter a type heading under an established pile
    // (e.g. **Sensei** under **Starting**) is not a new pile.
    const nestedType = explicitHeading && currentHeader?.pile && typeHeading &&
      pile?.reason === "Heading alias" && normalizeImportName(currentHeader.pile) !== headingKey &&
      sections.find(section => section.name === currentHeader.pile)?.criteria &&
      Object.values(sections.find(section => section.name === currentHeader.pile).criteria).flat().some(value => normalizeImportName(value) === headingKey);
    const isTypeHeading = !!typeHeading;
    const noQuantityOrHeadingTotal = !parsed.explicit || (base !== raw && (pile || isTypeHeading) && !/^[-+]?\d+\s/.test(raw));
    if (!exactCard && noQuantityOrHeadingTotal && pile && !nestedType) {
      headerId = String(line);
      pileTotal = count;
      pileQuantity = 0;
      headers.push({ id: headerId, line, raw, pile: pile.pile, reason: pile.reason });
      continue;
    }
    if (!exactCard && noQuantityOrHeadingTotal && isTypeHeading) {
      // A completed counted pile followed by a type heading starts an
      // automatically assigned section (e.g. Starting (5), Event (17)).
      const typePiles = types.get(typeHeading);
      const starting = currentHeader?.pile && pileVariants(currentHeader.pile).includes("starting");
      const leavesStarting = starting && typePiles?.size === 1 && !typePiles.has(currentHeader.pile);
      if ((pileTotal !== null && pileQuantity >= pileTotal) || leavesStarting) {
        headerId = null;
        pileTotal = null;
        pileQuantity = 0;
      }
      ignored.push({line, raw, reason: "Card type/header"}); continue;
    }
    const match = matchTextImportCard(index, parsed.query);
    if (position === 0 && !name && !exactCard && !parsed.explicit && !match.selectedId && !pile && !isTypeHeading) {
      const next = lines[1];
      const nextBase = next && headingBase(next.raw);
      const nextKey = normalizeImportName(nextBase);
      const nextIsExactCard = next && (exactNameIds(index, stripCardMarkup(next.raw)).length || index.byId.has(stripCardMarkup(next.raw)));
      const nextHeading = next && !nextIsExactCard && (matchTextImportPile(nextBase, sections, defaultSection) ||
        matchTypeHeading(types, nextKey, headingCount(next.raw) !== null));
      const nextQty = next && quantityAndName(next.raw, index);
      const separatedCardList = next && !/:\s*(?:\*\*|__)?$/.test(raw) && (next.line > line + 1 || /^#{1,6}\s+/.test(raw)) && nextQty.explicit &&
        !!matchTextImportCard(index, nextQty.query).selectedId;
      // An unquantified first line before a recognized section or clearly
      // separated card list is a title. Exact card names always take priority.
      if (nextHeading || separatedCardList) {
        name = base;
        ignored.push({line, raw, reason: "Deck name"}); continue;
      }
    }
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
  const needsCard = !card;
  const needsQuantity = !validQuantity(row.qty);
  const needsPile = !isValidPile(sections, pile) || !safeKey(pile);
  const ready = !needsCard && !needsQuantity && !needsPile;
  return { card, pile, ready, needsCard, needsQuantity, needsPile };
}

export function getTextImportReviewIssues(review, index, sections, defaultSection) {
  const pending = [];
  const headingCounts = new Map();
  for (const row of review.rows) {
    if (row.skip) continue;
    const result = resolveTextImportRow(row, index, review.headers, sections, defaultSection);
    if (result.ready) continue;
    pending.push(row);
    if (result.needsPile && row.headerId && !row.pileOverride) {
      headingCounts.set(row.headerId, (headingCounts.get(row.headerId) || 0) + 1);
    }
  }
  const headings = review.headers.filter(heading => headingCounts.has(heading.id))
    .map(heading => ({ ...heading, affectedLines: headingCounts.get(heading.id) }));
  return { pending, headings };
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

export function getTextImportOutcome(review, index, sections, defaultSection) {
  const result = buildImportedTextDeck(review.rows, index, review.headers, sections, defaultSection);
  if (result.tooLarge) return { status: "error", message: "Deck quantity is too large. Reduce the quantities and try again." };
  if (result.unresolved) return { status: "review" };
  if (!result.quantity) return { status: "error", message: "No cards to import. Edit the list and try again." };
  return { status: "import", deck: result.deck };
}
