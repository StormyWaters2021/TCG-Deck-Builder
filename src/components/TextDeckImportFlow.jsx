import React, { useEffect, useMemo, useState } from "react";
import AppModal from "./AppModal";
import { useOctgnSections } from "../utils/useDeckBuilderActions";
import { getCardSourceFile } from "../utils/cardsLoader";
import {
  AUTO_PILE, createTextImportIndex, describeImportCard, parseDeckText,
  searchTextImportCards, resolveTextImportRow, buildImportedTextDeck, getTextImportReviewIssues,
} from "../utils/deckTextImport.mjs";
import "./textDeckImport.css";

function PileSelect({ value, sections, onChange, label, allowHeader = false }) {
  return (
    <select aria-label={label} value={value} onChange={e => onChange(e.target.value)}>
      <option value="">{allowHeader ? "Use heading / automatic" : "Choose pile…"}</option>
      <option value={AUTO_PILE}>Automatic (card type)</option>
      {sections.map(section => <option key={section.name} value={section.name}>{section.name}</option>)}
    </select>
  );
}

function ReviewRow({ row, index, sections, defaultSection, headers, game, onChange }) {
  const [search, setSearch] = useState("");
  const [quantity, setQuantity] = useState(Number.isFinite(row.qty) ? String(row.qty) : "");
  const quantityValue = Number(quantity);
  const canSetQuantity = Number.isSafeInteger(quantityValue) && quantityValue > 0 && quantityValue <= 100000;
  const resolved = resolveTextImportRow(row, index, headers, sections, defaultSection);
  const searchIds = useMemo(() => search.trim() ? searchTextImportCards(index, search, 20) : [],
    [index, search]);
  const suggestedIds = row.candidates.filter(id => index.byId.has(id));
  const card = resolved.card;
  const label = `Line ${row.line}`;
  const issues = [
    resolved.needsCard && row.reason,
    resolved.needsQuantity && "Invalid quantity",
    resolved.needsPile && "Choose a pile",
  ].filter(Boolean);
  return (
    <div className="text-import-row">
      <div className="text-import-row-main">
        <span className="text-import-status needs-review" aria-label="Needs review">!</span>
        <div className="text-import-row-text">
          <strong>{row.raw}</strong>
          <small>{label} · {issues.join(" · ")}</small>
          {card && <small>{describeImportCard(card, index.settings)}</small>}
        </div>
        {card?.image && <img className="text-import-thumbnail" src={`https://tcgbuilder.net/images/${game}/${card.image}`} alt={card.name || "Matched card"} loading="lazy" />}
      </div>
      <div className="text-import-row-fields">
        {resolved.needsQuantity && <div className="text-import-quantity-field">
          <label>Qty<input aria-label={`${label} quantity`} type="number" min="1" max="100000" value={quantity} onChange={e => setQuantity(e.target.value)}/></label>
          <button type="button" className="main-button" disabled={!canSetQuantity} onClick={() => onChange({ qty: quantityValue })}>Set quantity</button>
        </div>}
        {resolved.needsCard && suggestedIds.length > 0 && <label>Suggested cards<select aria-label={`${label} card`} value={row.selectedId} onChange={e => onChange({ selectedId: e.target.value, reason: e.target.value ? "Selected by you" : "Choose a card" })}>
          <option value="">Select a card…</option>
          {suggestedIds.map(id => <option key={id} value={id}>{describeImportCard(index.byId.get(id), index.settings)}</option>)}
        </select></label>}
        {resolved.needsPile && <label>Pile<PileSelect label={`${label} pile`} value={row.pileOverride} sections={sections} allowHeader onChange={pileOverride => onChange({ pileOverride })}/></label>}
      </div>
      {resolved.needsCard && <div className="text-import-search">
        <label>Search for another card
          <input aria-label={`Search cards for line ${row.line}`} type="text" placeholder="Card name or set/card number…" value={search} onChange={e => setSearch(e.target.value)}/>
        </label>
        {search.trim() && <>
          <small role="status">{searchIds.length ? `${searchIds.length} matching ${searchIds.length === 1 ? "card" : "cards"} shown` : "No matching cards found."}</small>
          {searchIds.length > 0 && <div className="text-import-search-results" role="group" aria-label={`Search results for line ${row.line}`}>
            {searchIds.map(id => <button key={id} type="button" className="text-import-search-result"
              onClick={() => onChange({ selectedId: id, reason: "Selected by you" })}>
              {describeImportCard(index.byId.get(id), index.settings)}
            </button>)}
          </div>}
        </>}
      </div>}
      <div className="text-import-actions"><button type="button" className="main-button" onClick={() => onChange({ skip: true })}>Skip this line</button></div>
    </div>
  );
}

export default function TextDeckImportFlow({ open, initialText = "", cards, game, settings, hasCurrentDeck, onClose, onImport }) {
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const [review, setReview] = useState(null);
  const [error, setError] = useState("");
  const [sections, defaultSection, pileStatus] = useOctgnSections(
    game, open, settings?.octgnExport === false, settings?.fallbackGroup || "Main",
  );
  const index = useMemo(() => createTextImportIndex(cards, settings, getCardSourceFile), [cards, settings]);
  useEffect(() => {
    if (open) {
      setText(initialText);
      setName("");
      setReview(null);
      setError("");
    }
  }, [open, initialText, game]);

  const result = useMemo(() => review ? buildImportedTextDeck(review.rows, index, review.headers, sections, defaultSection) : null,
    [review, index, sections, defaultSection]);
  const ready = pileStatus === "ready" && sections?.some(section => section.name === defaultSection);
  const currentRows = review?.rows || [];
  const { pending, headings: unresolvedHeadings } = useMemo(() =>
    review ? getTextImportReviewIssues(review, index, sections, defaultSection) : { pending: [], headings: [] },
    [review, index, sections, defaultSection]);
  const resolvedCount = currentRows.length - pending.length - (result?.skipped || 0);
  const canImport = ready && result && result.quantity > 0 && result.unresolved === 0 && !result.tooLarge;

  function process() {
    try {
      const parsed = parseDeckText(text, index, sections, defaultSection);
      if (!parsed.rows.length) throw new Error("No card lines were found.");
      setReview(parsed);
      if (parsed.name) setName(parsed.name);
      setError("");
    } catch (err) { setError(err.message); }
  }
  function updateRow(id, patch) {
    setReview(current => ({ ...current, rows: current.rows.map(row => row.id === id ? { ...row, ...patch } : row) }));
  }
  function updateHeading(id, pile) {
    setReview(current => ({ ...current, headers: current.headers.map(heading => heading.id === id ? { ...heading, pile } : heading) }));
  }
  function apply() {
    if (!canImport) return;
    onImport(result.deck, name.trim());
  }

  return (
    <AppModal open={open} title={review ? "Review Deck Import" : "Import from Text"} onClose={onClose} modalClassName="text-import-modal">
      <div className="text-import-content">
        {!ready && <p className="text-import-warning" role="status">{pileStatus === "error" || (pileStatus === "ready" && !ready) ? "Could not load a valid deck-pile configuration. Reload the game and try again." : "Loading deck piles…"}</p>}
        {error && <p className="text-import-warning" role="alert">{error}</p>}
        {!review ? <>
          <label>Deck list
            <textarea autoFocus rows={12} placeholder={"Starting\n1 Mastery name\n\nLife Deck\n3x Card name\n2 Another card"} value={text} onChange={e => setText(e.target.value)}/>
          </label>
          <small>Paste a deck list with optional deck title, card-type or pile headings, and quantities. Matching printings default to the latest known set; specify a set/card number to choose a particular version. A card without a quantity counts as one copy.</small>
          <div className="text-import-actions">
            <button type="button" className="main-button" onClick={onClose}>Cancel</button>
            <button type="button" className="main-button" disabled={!ready || !text.trim() || !index.byId.size} onClick={process}>Process List</button>
          </div>
        </> : <>
          <label>Deck name (optional)<input type="text" value={name} onChange={e => setName(e.target.value)} placeholder="Imported deck name"/></label>
          <div className="text-import-summary">
            <div><strong>{resolvedCount}</strong><small>Matched lines</small></div>
            <div><strong>{pending.length}</strong><small>Needs review</small></div>
            <div><strong>{result.quantity}</strong><small>Cards ready</small></div>
            {result.skipped > 0 && <div><strong>{result.skipped}</strong><small>Skipped lines</small></div>}
          </div>
          {!!unresolvedHeadings.length && <div className="text-import-headings">
            {unresolvedHeadings.map(heading => <div className="text-import-heading" key={heading.id}>
              <div><strong>{heading.raw}</strong><small>Choose pile for {heading.affectedLines} card {heading.affectedLines === 1 ? "line" : "lines"}</small></div>
              <PileSelect label={`Heading on line ${heading.line}`} value={heading.pile} sections={sections || []} onChange={pile => updateHeading(heading.id, pile)}/>
            </div>)}
          </div>}
          {pending.length > 0 && <>
            <div className="text-import-review-toolbar">
              <button type="button" className="main-button" onClick={() => setReview(current => ({ ...current, rows: current.rows.map(row => pending.some(item => item.id === row.id) ? { ...row, skip: true } : row) }))}>Skip unresolved</button>
            </div>
            <div className="text-import-review-list">
              {pending.map(row => <ReviewRow key={row.id} row={row} index={index} sections={sections || []} defaultSection={defaultSection} headers={review.headers} game={game} onChange={patch => updateRow(row.id, patch)}/>)}
            </div>
          </>}
          {result.unresolved > 0 && <p className="text-import-warning" role="status">Resolve or explicitly skip every unmatched line before importing.</p>}
          {result.tooLarge && <p className="text-import-warning">Deck quantity is too large. Go back and reduce the quantities.</p>}
          {!result.unresolved && !result.tooLarge && result.quantity > 0 && <p role="status">Ready to import.</p>}
          {!result.unresolved && !result.quantity && <p className="text-import-warning">No cards to import. Go back to edit the list.</p>}
          {hasCurrentDeck && <small className="text-import-warning">Importing will replace your current deck. Nothing changes until you confirm.</small>}
          <div className="text-import-actions">
            <button type="button" className="main-button" onClick={() => { setReview(null); setError(""); }}>Back</button>
            <button type="button" className="main-button" onClick={onClose}>Cancel</button>
            <button type="button" className="main-button" disabled={!canImport} onClick={apply}>{hasCurrentDeck ? "Replace Deck" : "Import Deck"}</button>
          </div>
        </>}
      </div>
    </AppModal>
  );
}
