const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const positiveInt = value => (typeof value === "number" || typeof value === "string") && Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : 0;
const sum = values => [...values].reduce((total, value) => total + value, 0);

function addAllocation(map, name, quantity) {
  if (typeof name !== "string" || !name.trim() || !positiveInt(quantity)) return;
  name = name.trim();
  map.set(name, (map.get(name) || 0) + Number(quantity));
}

// Read both shared-deck group maps and the original OCTGN groups lists.
export function normalizeRepositoryDeck(payload, fallbackForCard = () => "Life Deck") {
  const raw = payload?.deck ?? payload?.cards ?? payload ?? {};
  const legacy = new Map();
  const warningIds = new Set();
  for (const [section, list] of Object.entries(payload?.groups || {})) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const id = item?.id ?? item?.cardId;
      if (id == null) continue;
      const key = String(id);
      if (!legacy.has(key)) legacy.set(key, new Map());
      const qty = item.qty ?? item.count ?? 1;
      if (!section.trim() || !positiveInt(qty)) warningIds.add(key);
      else addAllocation(legacy.get(key), section, qty);
    }
  }
  const rawEntries = Array.isArray(raw)
    ? raw.filter(item => item?.id != null || item?.cardId != null).map(item => [String(item.id ?? item.cardId), item])
    : Object.entries(raw);
  const combined = new Map();
  for (const [id, value] of rawEntries) {
    const count = positiveInt(typeof value === "number" ? value : value?.count ?? value?.qty ?? (Array.isArray(raw) ? 1 : 0));
    if (!count) { warningIds.add(id); continue; }
    const existing = combined.get(id) || { count: 0, allocations: new Map(), metadata: {} };
    existing.count += count;
    if (isRecord(value)) {
      const { group, count: ignoredCount, qty: ignoredQty, ...metadata } = value;
      existing.metadata = { ...existing.metadata, ...metadata };
      if (isRecord(group)) {
        for (const [section, quantity] of Object.entries(group)) {
          if (!section.trim() || !positiveInt(quantity)) warningIds.add(id);
          else addAllocation(existing.allocations, section, quantity);
        }
      } else if (typeof group === "string") addAllocation(existing.allocations, group, count);
      else if (group != null) warningIds.add(id);
    }
    combined.set(id, existing);
  }
  for (const id of legacy.keys()) if (!combined.has(id)) warningIds.add(id);
  const deck = Object.fromEntries([...combined].map(([id, entry]) => {
    const { count, metadata } = entry;
    const explicit = entry.allocations;
    const old = legacy.get(id) || new Map();
    const explicitTotal = sum(explicit.values());
    const oldTotal = sum(old.values());
    let allocations;
    // A complete per-card allocation is authoritative. Otherwise prefer a complete legacy allocation.
    if (explicitTotal === count) allocations = new Map(explicit);
    else if (oldTotal === count) allocations = new Map(old);
    else if (explicitTotal > 0 && explicitTotal < count) allocations = new Map(explicit);
    else if (oldTotal > 0 && oldTotal < count) allocations = new Map(old);
    else allocations = new Map();
    // Two sources can agree exactly, or a partial source can be a strict subset
    // of the complete source. Otherwise do not silently accept conflicting data.
    const subset = (a, b) => [...a].every(([name, qty]) => b.get(name) === qty);
    const compatible = !explicitTotal || !oldTotal ||
      (explicitTotal === count && subset(old, explicit)) ||
      (oldTotal === count && subset(explicit, old)) ||
      (explicitTotal === oldTotal && subset(explicit, old));
    if (explicitTotal > count || oldTotal > count || !compatible) warningIds.add(id);
    const remainder = count - sum(allocations.values());
    if (remainder > 0) addAllocation(allocations, fallbackForCard(id) || "Other", remainder);
    return [id, { ...metadata, count, group: Object.fromEntries(allocations) }];
  }));
  return { deck, warnings: [...warningIds] };
}

export function expandRepositoryEntries(deck, byId, resolveSection = (_card, pile) => pile) {
  return Object.entries(deck).flatMap(([id, entry]) => {
    const card = byId.get(id);
    return Object.entries(entry.group).map(([pile, qty]) => ({ id, qty, card, octgnSection: resolveSection(card, pile) }));
  });
}

// Combine copies only when they are actually in the same display group.
export function combineRepositoryEntries(entries) {
  const combined = new Map();
  for (const entry of entries) {
    const previous = combined.get(entry.id);
    combined.set(entry.id, previous ? { ...previous, qty: previous.qty + entry.qty } : { ...entry });
  }
  return [...combined.values()];
}

export function repositoryCardEditingReady(status, game, settings, octgnConfig, cards) {
  return status?.game === game && status.state === "ready" &&
    (!settings?.octgnExport || Boolean(octgnConfig)) && (!octgnConfig || cards.length > 0);
}

export function formatRepositoryDeckEdit(deck) {
  return Object.entries(deck).flatMap(([id, entry]) => Object.entries(entry.group).map(([pile, qty]) => `${id},${qty},${pile}`)).join("\n");
}

export function parseRepositoryDeckEdit(text, previous, fallbackForCard, configuredPiles = []) {
  const rows = new Map();
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [rawId, rawQty, ...pileParts] = line.split(",");
    const id = rawId.trim();
    const qty = Number(rawQty?.trim());
    if (!/^[A-Za-z0-9_.:-]{1,150}$/.test(id) || !Number.isSafeInteger(qty) || qty < 1 || qty > 99) throw new Error("Invalid card or quantity: " + line);
    const prior = Object.hasOwn(previous, id) ? previous[id] : undefined;
    const priorPiles = Object.keys(prior?.group || {});
    let pile = pileParts.join(",").trim();
    if (!pile) {
      if (priorPiles.length > 1) throw new Error("Specify a pile for each quantity of split card: " + id);
      pile = priorPiles[0] || fallbackForCard(id) || "Other";
    }
    if (configuredPiles.length && !configuredPiles.includes(pile) && !priorPiles.includes(pile)) throw new Error("Unknown pile: " + pile);
    if (!rows.has(id)) rows.set(id, new Map());
    const allocations = rows.get(id);
    if (allocations.has(pile)) throw new Error("Duplicate card in the same pile: " + line);
    allocations.set(pile, qty);
    if (sum(allocations.values()) > 99) throw new Error("Total card quantity exceeds 99: " + id);
  }
  if (!rows.size || rows.size > 400) throw new Error("A deck must contain 1–400 distinct cards.");
  return Object.fromEntries([...rows].map(([id, allocations]) => [id, {
    ...(Object.hasOwn(previous, id) ? previous[id] : {}), count: sum(allocations.values()), group: Object.fromEntries(allocations)
  }]));
}

export function replaceRepositoryDeck(payload, deck) {
  if (!isRecord(payload) || (!Object.hasOwn(payload, "deck") && !Object.hasOwn(payload, "cards"))) return { deck };
  const { deck: oldDeck, cards: oldCards, groups: oldGroups, ...metadata } = payload;
  if (isRecord(oldGroups)) {
    const groups = new Map();
    for (const [id, entry] of Object.entries(deck)) for (const [section, qty] of Object.entries(entry.group)) {
      if (!groups.has(section)) groups.set(section, []);
      const original = Array.isArray(oldGroups[section]) ? oldGroups[section].filter(row => String(row?.id ?? row?.cardId) === id) : [];
      // Preserve unchanged legacy rows (including any additional row fields).
      if (original.length && sum(original.map(row => positiveInt(row.qty ?? row.count ?? 1))) === qty) groups.get(section).push(...original);
      else groups.get(section).push({ id, qty });
    }
    return { ...metadata, deck, groups: Object.fromEntries(groups) };
  }
  return { ...metadata, deck };
}
