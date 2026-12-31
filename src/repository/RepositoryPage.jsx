import { fetchGameConfig } from "../utils/gameConfigLoader";
import BulkDeckSubmission from "./BulkDeckSubmission";
import DeckExportMenu from "../components/DeckExportMenu";
import ImageExportFlow from "../components/ImageExportFlow";
import ProxyPdfExportFlow from "../components/ProxyPdfExportFlow";
import PdfDecklistExportFlow from "../components/PdfDecklistExportFlow";
import { buildDeckTextExport } from "../utils/deckTextExport";
import { exportDeckOCTGN, buildDragonDiceTTSString } from "../utils/deckExportHelpers";
import React, { useEffect, useMemo, useRef, useState } from "react";
import CardPreview from "../components/CardPreview";
import { DeckStats } from "../panels/DeckPanel";
import { loadCardsForGame } from "../utils/cardsLoader";
import { repositoryRequest, repositoryWrite } from "./repositoryApi";
import "./repository.css";
import { normalizeRepositoryDeck, expandRepositoryEntries, combineRepositoryEntries, formatRepositoryDeckEdit, parseRepositoryDeckEdit, replaceRepositoryDeck, repositoryCardEditingReady } from "./repositoryDeckData.mjs";
import { orderDeckGroups, resolveOctgnSection, flowDeckColumns, partitionPinnedDeckEntries, makeDeckDisplayEntries, flowDeckColumnsWithPinned } from "./deckDisplayLayout";

const PAGE_SIZE = 20;
const DEFAULT_PREVIEW_SIZES = { small: 180, medium: 260, large: 360 };
const PREVIEW_SIZE_NAMES = Object.keys(DEFAULT_PREVIEW_SIZES);

function formatPlacement(value) {
  if (value === null || value === undefined || String(value).trim() === "") return "";
  const raw = String(value).trim();
  if (!/^\d+$/.test(raw)) return raw;
  const place = Number(raw);
  if (!Number.isSafeInteger(place) || place < 1) return raw;
  const lastTwo = place % 100;
  const suffix = lastTwo >= 11 && lastTwo <= 13 ? "th" :
    place % 10 === 1 ? "st" : place % 10 === 2 ? "nd" : place % 10 === 3 ? "rd" : "th";
  return `${place}${suffix} Place`;
}

function storedPreviewSize(game) {
  try {
    const stored = window.localStorage.getItem(`tcgbuilder:repository:preview-size:${game}`);
    return PREVIEW_SIZE_NAMES.includes(stored) ? stored : "";
  } catch {
    return "";
  }
}

function RepositoryHoverPreview({ card, game, position, width, onClose }) {
  return <div className="repository-card-hover" style={{ ...position, "--repository-preview-width": `${width}px` }}>
    <button type="button" className="repository-preview-close" aria-label="Close card preview" onClick={onClose}>×</button>
    <CardPreview card={card} game={game} showName={true} />
  </div>;
}
function RepositoryTextColumns({ sections, headerBlocks = [], footerBlocks = [], maxColumns, preview, setPreview, openPreview, previewPosition, previewWidth, game }) {
  const containerRef = useRef(null);
  const measureRef = useRef(null);
  const [width, setWidth] = useState(0);
  const [sizes, setSizes] = useState({});
  useEffect(() => {
    const node = containerRef.current;
    if (!node) return;
    if (typeof ResizeObserver === "undefined") { setWidth(node.clientWidth); return; }
    const observer = new ResizeObserver(() => setWidth(node.clientWidth));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const count = Math.max(1, Math.min(maxColumns, width < 580 ? 1 : width < 850 ? 2 : 3));
  const groups = useMemo(() => sections.map(section => ({ ...section, total: section.items.reduce((sum, item) => sum + item.qty, 0) })), [sections]);
  const pinned = headerBlocks.length > 0 || footerBlocks.length > 0;
  const stream = useMemo(() => makeDeckDisplayEntries(groups, headerBlocks, footerBlocks), [groups, headerBlocks, footerBlocks]);
  useEffect(() => {
    const node = measureRef.current;
    if (!node || !width) return;
    const update = () => {
      const next = {};
      node.querySelectorAll("[data-entry-key]").forEach(row => { const height = row.getBoundingClientRect().height; next[row.dataset.entryKey] = height; next[`${row.dataset.groupName}:${row.dataset.cardId}`] = height; });
      setSizes(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
    };
    update();
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(update);
      observer.observe(node);
      return () => observer.disconnect();
    }
  }, [width, count, stream]);
  const columns = useMemo(() => pinned
    ? flowDeckColumnsWithPinned(stream, count, sizes, 27, 2)
    : flowDeckColumns(groups, count, sizes, 30, 2), [pinned, stream, count, sizes, groups]);
  const name = item => `${item.card?.name ?? item.id}${item.card?.Subtitle || item.card?.subtitle ? ` — ${item.card.Subtitle ?? item.card.subtitle}` : ""}`;
  return <div className="repository-deck-flow" ref={containerRef} style={{ "--repository-flow-columns": count }}>
    <div className="repository-flow-measure" ref={measureRef} aria-hidden="true">{stream.all.map(entry => <div className="repository-card-entry" data-entry-key={entry.entryKey} data-group-name={entry.group} data-card-id={entry.item.id} key={entry.entryKey}><div className="repository-card-name"><span className="repository-card-quantity">{entry.item.qty}×</span><span className="repository-card-label">{name(entry.item)}</span></div></div>)}</div>
    <div className="repository-flow-columns">{columns.map((column, index) => <div className="repository-flow-column" key={index}>{column.map((entry, i) => {
      const { id, qty, card } = entry.item;
      const previewKey = entry.entryKey || `${entry.group}:${id}`;
      const previous = column[i - 1];
      const changedGroup = !previous || (entry.groupKey || entry.group) !== (previous.groupKey || previous.group);
      return <React.Fragment key={entry.entryKey || `${entry.group}:${id}`}>
        {entry.blockStart && <h3 className="repository-inline-pinned-title">{entry.blockName} ({entry.blockTotal})</h3>}
        {entry.mainStart && <h3 className="repository-inline-main-title">Main Deck ({entry.mainTotal})</h3>}
        {(entry.first || changedGroup) && <h3 className="repository-card-section-title">{entry.group}{entry.first ? ` (${entry.total})` : " (continued)"}</h3>}
        <div className="repository-card-entry" onMouseEnter={e => openPreview(previewKey, e.currentTarget)} onMouseLeave={() => setPreview(null)}>
          <button type="button" className="repository-card-name" onClick={e => preview === previewKey ? setPreview(null) : openPreview(previewKey, e.currentTarget)} onFocus={e => { if (preview !== previewKey) openPreview(previewKey, e.currentTarget); }}><span className="repository-card-quantity">{qty}×</span><span className="repository-card-label">{name(entry.item)}</span></button>
          {preview === previewKey && card && <RepositoryHoverPreview card={card} game={game} position={previewPosition} width={previewWidth} onClose={() => setPreview(null)} />}
        </div>
      </React.Fragment>;
    })}</div>)}</div>
  </div>;
}

function RepositoryGridSections({ sections, headerBlocks = [], footerBlocks = [], game, preview, setPreview, openPreview, previewPosition, previewWidth }) {
  const pinned = headerBlocks.length > 0 || footerBlocks.length > 0;
  const mainTotal = sections.reduce((total, group) => total + group.items.reduce((sum, item) => sum + item.qty, 0), 0);
  const pinnedGroups = (blocks, side) => blocks.map((block, blockIndex) => ({
    name: block.name,
    items: combineRepositoryEntries(block.groups.flatMap(group => group.items)),
    key: `${side}:${blockIndex}`
  }));
  const displayGroups = [
    ...pinnedGroups(headerBlocks, "header"),
    ...sections.map((section, i) => ({ ...section, key: `main:${i}`, mainHeading: pinned && i === 0 ? `Main Deck (${mainTotal})` : "" })),
    ...pinnedGroups(footerBlocks, "footer")
  ];
  return <div className="repository-grid-flow">{displayGroups.map(section => <div className="repository-card-section" key={section.key}>
    {section.blockHeading && <h3 className="repository-inline-pinned-title">{section.blockHeading}</h3>}
    {section.mainHeading && <h3 className="repository-inline-main-title">{section.mainHeading}</h3>}
    <h3 className="repository-card-section-title">{section.name} ({section.items.reduce((sum, item) => sum + item.qty, 0)})</h3>
    <div className="repository-cards-grid">{section.items.map(({id,qty,card}) => <div className="repository-card-entry" key={id} onMouseEnter={e => { if (window.matchMedia?.("(hover: hover)")?.matches) openPreview(`${section.key}:${id}`,e.currentTarget); }} onMouseLeave={() => setPreview(null)}>
      {card ? <CardPreview card={card} game={game} showName={false} quantity={qty} /> : <span>{qty}× {id}</span>}
      {preview === `${section.key}:${id}` && card && <RepositoryHoverPreview card={card} game={game} position={previewPosition} width={previewWidth} onClose={() => setPreview(null)} />}
    </div>)}</div>
  </div>)}</div>;
}

function RepositoryPanel({ record, cards, settings, columnConfig, groupBy, mode, previewWidth, onLoadInBuilder, canSubmit, role, events, repositoryConfig, onChanged }) {
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState(null);
  const [editError, setEditError] = useState("");
  const [saving, setSaving] = useState(false);
  const [cardEditText,setCardEditText] = useState("");
  const [initialCardEditText,setInitialCardEditText] = useState("");
  const [cardEditReady,setCardEditReady] = useState(false);
  const [octgnConfig, setOctgnConfig] = useState(null);
  const [octgnStatus, setOctgnStatus] = useState({ game: null, state: "loading" });
  useEffect(() => {
    let active = true;
    setOctgnConfig(null);
    setOctgnStatus({ game: record.game, state: "loading" });
    fetchGameConfig(record.game, "octgn.json", { optional: true })
      .then(r => r.ok ? r.json() : r.status === 404 ? null : Promise.reject(new Error("Unable to load OCTGN configuration")))
      .then(config => { if (active) { setOctgnConfig(config); setOctgnStatus({ game: record.game, state: "ready" }); } })
      .catch(() => { if (active) setOctgnStatus({ game: record.game, state: "error" }); });
    return () => { active = false; };
  }, [record.game]);
  const cardEditingReady = repositoryCardEditingReady(octgnStatus, record.game, settings, octgnConfig, cards);
  const [preview, setPreview] = useState(null);
  const [previewPosition,setPreviewPosition] = useState({left:0,top:0});
  useEffect(() => { setPreview(null); }, [record.game, groupBy, mode, previewWidth]);
  const openPreview = (id,element) => {
    const rect=element.getBoundingClientRect();
    const width=Math.min(previewWidth,window.innerWidth-24);
    const height=Math.min(Math.round(width*1.6),window.innerHeight-24);
    const left=rect.right+12+width<=window.innerWidth-12 ? rect.right+12 : Math.max(12,rect.left-width-12);
    const top=Math.max(12,Math.min(rect.top,window.innerHeight-height-12));
    setPreviewPosition({left,top});setPreview(id);
  };
  const imageRef = useRef(null);
  const proxyRef = useRef(null);
  const pdfRef = useRef(null);
  const byId = useMemo(() => new Map(cards.map(card => [String(card.id), card])), [cards]);
  const fallbackForCard = useMemo(() => id => octgnConfig
    ? resolveOctgnSection(byId.get(String(id)), null, octgnConfig)
    : "Life Deck", [byId, octgnConfig]);
  const { deck: repoDeck, warnings: allocationWarnings } = useMemo(
    () => normalizeRepositoryDeck(record.deck_json, fallbackForCard), [record.deck_json, fallbackForCard]);
  const deckName = record.name || "Repository Deck";
  const actions = {
    decklistImage: () => imageRef.current?.open(),
    proxyPdf: () => proxyRef.current?.open(),
    decklistPdf: () => pdfRef.current?.open(),
    deckText: () => {
      const text = buildDeckTextExport({ deck: repoDeck, cards, settings, octgnOverrides: {} });
      if (!text.trim()) return window.alert("No valid cards found to export.");
      const blob = new Blob([text], {type: "text/plain;charset=utf-8"});
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url; link.download = `${deckName.replace(/[\\/:*?"<>|]/g, "").trim() || "deck"}.txt`;
      link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    shareLink: () => navigator.clipboard?.writeText(`${window.location.origin}${window.location.pathname}?page=repository&game=${encodeURIComponent(record.game)}&code=${encodeURIComponent(record.share_code)}`),
    octgn: () => exportDeckOCTGN(repoDeck, cards, settings, deckName, {}, settings.groupOptions?.[0] || "Type", (title, message) => window.alert(`${title}\n${message}`)),
    tabletopSimulator: async () => {
      const value = buildDragonDiceTTSString(repoDeck, cards);
      if (!value) return window.alert("No valid cards found to export.");
      try { await navigator.clipboard.writeText(value); window.alert("Tabletop Simulator export copied to clipboard."); }
      catch { window.prompt("Copy Tabletop Simulator export:", value); }
    },
  };
  const entries = useMemo(() => expandRepositoryEntries(repoDeck, byId,
    (card, pile) => resolveOctgnSection(card, pile, octgnConfig)), [repoDeck, byId, octgnConfig]);
  const allCardsTotal = entries.reduce((sum, entry) => sum + entry.qty, 0);
  const { sections, headerBlocks, footerBlocks } = useMemo(() => {
    const pinned = partitionPinnedDeckEntries(entries, repositoryConfig?.layout?.pinnedSections, octgnConfig, settings?.pinnedOctgnGroups);
    function compareEntries(a,b,config) {
      const fields = config?.by || ["name"];
      for (const field of fields) {
        const av = String(a.card?.[field] ?? "");
        const bv = String(b.card?.[field] ?? "");
        const custom = config?.order?.[field];
        if (Array.isArray(custom)) {
          const ai = custom.indexOf(av), bi = custom.indexOf(bv);
          if (ai !== -1 && bi !== -1 && ai !== bi) return ai-bi;
          if (ai !== -1) return -1;
          if (bi !== -1) return 1;
        }
        const an = parseFloat(av), bn = parseFloat(bv);
        const result = !Number.isNaN(an) && !Number.isNaN(bn) ? an-bn : av.localeCompare(bv);
        if (result) return result;
      }
      return 0;
    }
    const sortGroups = blocks => blocks.map(block => ({
      ...block,
      groups: block.groups.map(group => ({
        ...group,
        items: combineRepositoryEntries(group.items).sort((a,b) => compareEntries(a,b,group.sort || settings?.groupSort?.[group.name]))
      }))
    }));
    const grouped = new Map();
    for (const { id, qty, card, octgnSection } of pinned.remaining) {
      // OCTGN grouping uses the saved/imported section; other grouping modes
      // always derive their groups from the actual card properties.
      const value = groupBy === "OCTGN" ? octgnSection : (card?.[groupBy] || "Other");
      const group = Array.isArray(value) ? value.join(", ") : String(value);
      if (!grouped.has(group)) grouped.set(group, []);
      grouped.get(group).push({id,qty,card});
    }
    const names = [...grouped.keys()].sort((a, b) => a.localeCompare(b));
    const groups = names.map(name => ({name, items: combineRepositoryEntries(grouped.get(name)).sort((a,b) => compareEntries(a,b,settings?.groupSort?.[name]))}));
    return {
      sections: orderDeckGroups(groups, repositoryConfig?.layout?.groupPositions?.[groupBy] || {}),
      headerBlocks: sortGroups(pinned.header),
      footerBlocks: sortGroups(pinned.footer)
    };
  }, [entries, groupBy, repoDeck, settings, octgnConfig, repositoryConfig]);
  const maxColumns = columnConfig?.maxColumns || 3;
  return <div className="repository-panel">
    <div className="repository-panel-summary"><strong title="Includes all sections; game-specific deck totals may exclude Starting cards">Total: {allCardsTotal}</strong>{cards.length > 0 && settings?.gameName && <DeckStats deck={repoDeck} cards={cards} settings={settings} />}</div>
    {mode === "text"
      ? <RepositoryTextColumns sections={sections} headerBlocks={headerBlocks} footerBlocks={footerBlocks} maxColumns={maxColumns} preview={preview} setPreview={setPreview} openPreview={openPreview} previewPosition={previewPosition} previewWidth={previewWidth} game={record.game} />
      : <RepositoryGridSections sections={sections} headerBlocks={headerBlocks} footerBlocks={footerBlocks} game={record.game} preview={preview} setPreview={setPreview} openPreview={openPreview} previewPosition={previewPosition} previewWidth={previewWidth} />}
    {!entries.length && <p>No cards in this record.</p>}
    {allocationWarnings.length > 0 && <p className="repository-error" role="alert">Stored pile quantities conflict for {allocationWarnings.length} card(s). Review the original deck before editing.</p>}
    <div className="repository-actionbar">{!cards.length && <small>Card catalog is still loading; exports may be incomplete.</small>}<DeckExportMenu settings={settings} actions={actions} /><button type="button" onClick={() => onLoadInBuilder?.(repoDeck)}>Load in Deck Builder</button>
    {role && <div className="repository-admin-actions"><button type="button" onClick={()=>{setEditForm({name:record.name,player_name:record.player_name||"",event_id:record.event_id||events.find(e=>e.event_name===record.event_name&&e.season===(record.metadata_json?.season||"")&&e.format===(record.metadata_json?.format||""))?.event_id||"",place:record.metadata_json?.place??"",style:record.metadata_json?.style||"",deck_json:structuredClone(record.deck_json)});const text=formatRepositoryDeckEdit(repoDeck);setCardEditText(text);setInitialCardEditText(text);setCardEditReady(cardEditingReady);setEditError("");setEditing(true);}}>Edit</button>{role === "admin" && <button type="button" onClick={async()=>{if(!window.confirm(`Hide ${record.name} from the repository? This can be recovered from D1.`))return;try{await repositoryWrite("/decks/delete",{game:record.game,share_code:record.share_code});onChanged();}catch(error){window.alert(error.message);}}}>Delete</button>}</div>}</div>
    {editing && editForm && <div className="repository-edit-backdrop"><form className="repository-edit-modal" onSubmit={async e=>{e.preventDefault();setSaving(true);setEditError("");try{const data={...editForm,game:record.game,share_code:record.share_code,place:editForm.place===""?null:Number(editForm.place)};
      if(role === "admin") {
        if(cardEditText !== initialCardEditText) {
          if(!cardEditReady || !cardEditingReady) throw new Error("Card configuration is not ready. Close and reopen the editor after loading.");
          if(allocationWarnings.length) throw new Error("Stored pile quantities conflict. Review the original deck before changing cards.");
          const deck = parseRepositoryDeckEdit(cardEditText, repoDeck, fallbackForCard, (octgnConfig?.sections || []).map(section => section.name));
          data.deck_json = replaceRepositoryDeck(editForm.deck_json, deck);
        }
      } else delete data.deck_json;await repositoryWrite("/decks/update",data);setEditing(false);onChanged();}catch(error){setEditError(error.message);}finally{setSaving(false);}}}>
      <h3>Edit Deck</h3>{["name","player_name","place",...(repositoryConfig?.styleDetection ? ["style"] : [])].map(key=><label key={key}>{({name:"Deck Name",player_name:"Player Name",season:"Season",format:"Format",place:"Place",style:"Style"})[key]}<input type={key==="event_date"?"date":key==="place"?"number":"text"} min={key==="place"?1:undefined} value={editForm[key]} onChange={e=>setEditForm(v=>({...v,[key]:e.target.value}))}/></label>)}
      <label>Event<select required value={editForm.event_id || ""} onChange={e=>setEditForm(v=>({...v,event_id:Number(e.target.value)}))}><option value="">Select event</option>{events.map(e=><option key={e.event_id} value={e.event_id}>{e.season ? `${e.season} · ` : ""}{e.event_name}{e.format ? ` — ${e.format}` : ""} · {e.event_date}</option>)}</select></label>
      <small>Event date, season, and format are inherited from the selected event. Use the event editor in Submit Decks to correct an event.</small>
      {role === "admin" && <label>Cards (one per line: GUID,quantity,pile; repeat GUID for different piles)<textarea rows="7" disabled={!cardEditReady || !cardEditingReady} value={cardEditText} onChange={e=>setCardEditText(e.target.value)}/>{(!cardEditReady || !cardEditingReady) && <small>Card editing is unavailable until the game configuration and card catalog are ready. Close and reopen the editor to retry. Metadata can still be edited.</small>}</label>}
      {editError && <p role="alert" className="repository-error">{editError}</p>}<div className="repository-edit-buttons"><button disabled={saving} type="button" onClick={()=>setEditing(false)}>Cancel</button><button disabled={saving} type="submit">Save Changes</button></div>
    </form></div>}
    <ImageExportFlow ref={imageRef} deck={repoDeck} cards={cards} settings={settings} deckName={deckName} game={record.game} shareCode={record.share_code} shareKind="repository" octgnSections={null} octgnDefaultSection={null} panelIgnoreSections={[]} />
    <ProxyPdfExportFlow ref={proxyRef} deck={repoDeck} cards={cards} settings={settings} deckName={deckName} game={record.game} octgnSections={null} octgnDefaultSection={null} panelIgnoreSections={[]} />
    <PdfDecklistExportFlow ref={pdfRef} deck={repoDeck} cards={cards} settings={settings} deckName={deckName} game={record.game} hideTriggerButton />
  </div>;
}
export default function RepositoryPage({ game, activeCardsGame, activeCards, settings, isMobileLayout = false, onBack, onLoadInBuilder, currentUser }) {
  const initialParams = new URLSearchParams(window.location.search);
  const [canSubmit, setCanSubmit] = useState(false);
  const [role, setRole] = useState(null);
  const [submitOpen, setSubmitOpen] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [events, setEvents] = useState([]);
  const [seasons, setSeasons] = useState([]);
  const [repositoryConfig, setRepositoryConfig] = useState({});
  const [repositoryConfigReady, setRepositoryConfigReady] = useState(false);
  const [groupBy, setGroupBy] = useState("Type");
  const [mode, setMode] = useState("text");
  const [previewSizePreference, setPreviewSizePreference] = useState(() => storedPreviewSize(game));
  const groupOptions = useMemo(() => {
    const options = [...(settings?.groupOptions || ["Type"])];
    if (!options.includes("Type")) options.unshift("Type");
    if (settings?.octgnExport && !options.includes("OCTGN")) options.push("OCTGN");
    return options;
  }, [settings]);
  const selectedGroup = groupOptions.includes(groupBy) ? groupBy : groupOptions[0];
  const previewSettings = repositoryConfig?.layout?.cardPreview || {};
  const defaultPreviewSize = PREVIEW_SIZE_NAMES.includes(previewSettings.defaultSize) ? previewSettings.defaultSize : "medium";
  const previewSize = previewSizePreference || defaultPreviewSize;
  const configuredPreviewWidth = Number(previewSettings.sizes?.[previewSize]);
  const previewWidth = Number.isInteger(configuredPreviewWidth) && configuredPreviewWidth >= 120 && configuredPreviewWidth <= 520
    ? configuredPreviewWidth : DEFAULT_PREVIEW_SIZES[previewSize];
  useEffect(() => {
    setGroupBy("Type");
    setMode("text");
    setPreviewSizePreference(storedPreviewSize(game));
  }, [game]);
  const changePreviewSize = value => {
    setPreviewSizePreference(value);
    try { window.localStorage.setItem(`tcgbuilder:repository:preview-size:${game}`, value); } catch { /* storage unavailable */ }
  };
  useEffect(() => {
    let active = true; setCanSubmit(false); setRole(null);
    if (currentUser) repositoryRequest("/permissions",{game}).then(result => { if (active) {setCanSubmit(result.canSubmit === true);setRole(result.role||null);} }).catch(() => {});
    return () => { active = false; };
  }, [currentUser,game]);
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState({});
  const [sort, setSort] = useState("events");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState({ decks: [], total: 0 });
  const [expanded, setExpanded] = useState(!initialParams.get("game") || initialParams.get("game") === game ? initialParams.get("code") || null : null);
  const [detail, setDetail] = useState(null);
  const [cards, setCards] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [config, setConfig] = useState([]);
  const [columnConfig, setColumnConfig] = useState({ maxColumns: 3, singleColumnGroups: [] });
  const [configError, setConfigError] = useState("");
  useEffect(() => {
    let active = true;
    setConfig([]);
    setRepositoryConfig({});
    setRepositoryConfigReady(false);
    setColumnConfig({ maxColumns: 3, singleColumnGroups: [] });
    setConfigError("");
    setFilters({});
    setPage(1);
    if (!game) return () => { active = false; };
    const base = import.meta.env.BASE_URL || "/";
    const url = `${base.replace(/\/$/, "")}/games/${encodeURIComponent(game)}/repository.json`;
    fetchGameConfig(game, "repository.json", { optional: true })
      .then(async response => {
        if (response.status === 404) return null;
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        // Vite and some static hosts return index.html for unknown paths.
        const contentType = response.headers.get("content-type") || "";
        if (!contentType.toLowerCase().includes("json")) {
          throw new Error("Expected JSON, but server returned another content type (check that repository.json exists).");
        }
        return response.json();
      })
      .then(value => {
        if (!active) return;
        if (value === null) { setRepositoryConfigReady(true); return; }
        if (!value || !Array.isArray(value.filters)) throw new Error("repository.json must contain a filters array.");
        const ids = new Set();
        const validated = value.filters.map(field => {
          if (!field || typeof field.id !== "string" || !/^[a-zA-Z0-9_-]+$/.test(field.id) ||
              typeof field.label !== "string" || field.type !== "select" || !Array.isArray(field.options) || ids.has(field.id)) {
            throw new Error("Invalid repository filter: each filter needs a unique id, label, type 'select', and options array.");
          }
          if (!field.options.every(option => typeof option === "string" ||
              (option && typeof option.value === "string" && typeof option.label === "string"))) {
            throw new Error(`Invalid options for repository filter '${field.id}'.`);
          }
          ids.add(field.id);
          return field;
        });
        const columns = value.layout?.columns;
        if (columns !== undefined && (typeof columns !== "object" || columns === null || Array.isArray(columns) ||
            (columns.maxColumns !== undefined && ![1, 2, 3].includes(columns.maxColumns)) ||
            (columns.singleColumnGroups !== undefined && (!Array.isArray(columns.singleColumnGroups) || !columns.singleColumnGroups.every(name => typeof name === "string"))))) {
          throw new Error("Invalid repository layout.columns: maxColumns must be 1, 2, or 3 and singleColumnGroups must be an array of group names.");
        }
        setColumnConfig({ maxColumns: columns?.maxColumns ?? 3, singleColumnGroups: columns?.singleColumnGroups ?? [] });
        setConfig(validated);
        setRepositoryConfig(value);
        setRepositoryConfigReady(true);
      })
      .catch(err => { if (active) setConfigError(`Repository configuration: ${err.message}`); });
    return () => { active = false; };
  }, [game]);
  useEffect(()=>{let active=true;if(!game){setEvents([]);setSeasons([]);return;}repositoryRequest("/events",{game}).then(result=>{if(active){setEvents(result.events||[]);setSeasons(result.seasons||[]);}}).catch(()=>{if(active){setEvents([]);setSeasons([]);}});return()=>{active=false;};},[game,refresh]);
  useEffect(() => { let active = true; if (!game) { setResult({decks: [], total: 0}); return; } setLoading(true); setError(""); const params = {game, q: search, sort, page, limit: PAGE_SIZE}; Object.entries(filters).forEach(([k,v]) => {if(v) params[["placement","season","format","event"].includes(k)?k:`field.${k}`] = v;}); repositoryRequest("/decks", params).then(data => {if(active)setResult(data);}).catch(e=>{if(active)setError(e.message);}).finally(()=>{if(active)setLoading(false);}); return ()=>{active=false;}; }, [game, search, sort, page, filters, refresh]);
  useEffect(() => {let active = true; if (!expanded) {setDetail(null);return;} repositoryRequest(`/decks/${encodeURIComponent(expanded)}`).then(d=>{if(active)setDetail(d);}).catch(e=>{if(active)setError(e.message);}); return ()=>{active=false;};},[expanded]);
  const cardsGame = detail?.game || game;
  useEffect(()=>{let active=true;if(!expanded || !cardsGame)return; if(cardsGame === activeCardsGame && activeCards?.length) {setCards(activeCards);return;} setCards([]);Promise.all([loadCardsForGame(cardsGame), fetchGameConfig(cardsGame, "settings.json").catch(()=>null)]).then(([c])=>{if(active)setCards(c);}).catch(()=>{});return ()=>{active=false;};},[expanded,cardsGame,activeCardsGame,activeCards]);
  // The API results are authoritative. An expanded deck must not be injected into
  // a filtered result set simply because it was previously selected.
  const show = result.decks;
  const clearSelection = () => {
    setExpanded(null);
    setDetail(null);
    const url = new URL(window.location.href);
    url.searchParams.delete("code");
    window.history.replaceState({}, "", url);
  };
  const clearFilters = () => {
    setSearch("");
    setFilters({});
    setSort("events");
    setPage(1);
    clearSelection();
  };
  const hasActiveFilters = Boolean(search || sort !== "events" || page !== 1 || Object.values(filters).some(Boolean));
  return <main className={`repository-page ${isMobileLayout ? "repository-page--mobile" : "repository-page--desktop"}`}><div className="repository-page-heading"><div className="repository-page-title"><h2>Deck DB</h2>{game && !loading && !error && <small>{result.total} decks</small>}</div><div className="repository-page-actions">{canSubmit && <><button type="button" disabled={!repositoryConfigReady} onClick={() => setSubmitOpen(true)}>Submit Deck</button></>}<button type="button" onClick={onBack}>Back to Builder</button></div></div>
    <div className="repository-search-row">
      <label className="repository-search-field">Search<input value={search} onChange={e=>{setSearch(e.target.value);setPage(1);clearSelection();}} placeholder="Deck, player, event…" /></label>
      <label className="repository-sort-field">Sort<select value={sort} onChange={e=>{setSort(e.target.value);setPage(1);clearSelection();}}><option value="events">Newest events</option><option value="additions">Newest additions</option><option value="player">Player name</option><option value="name">Deck name</option></select></label>
      <div className="repository-display-controls">
        <label>Group by<select value={selectedGroup} onChange={e=>setGroupBy(e.target.value)}>{groupOptions.map(option=><option key={option} value={option}>{option}</option>)}</select></label>
        <div className="repository-view-toggle" role="group" aria-label="Deck display"><button type="button" className={mode === "text" ? "repository-selected" : ""} onClick={() => setMode("text")}>Text</button><button type="button" className={mode === "grid" ? "repository-selected" : ""} onClick={() => setMode("grid")}>Grid</button></div>
        <label>Preview<select value={previewSize} onChange={e=>changePreviewSize(e.target.value)}>{PREVIEW_SIZE_NAMES.map(size=><option key={size} value={size}>{size.charAt(0).toUpperCase()+size.slice(1)}</option>)}</select></label>
      </div>
    </div>
    <div className="repository-filters">
    {config.filter(f=>f.id==="style" && f.filterable !== false).map(f=><label key={f.id}>{f.label}<select value={filters[f.id]||""} onChange={e=>{setFilters(prev=>({...prev,[f.id]:e.target.value}));setPage(1);clearSelection();}}><option value="">All</option>{(f.options||[]).map(o=><option key={typeof o === "string" ? o:o.value} value={typeof o === "string" ? o:o.value}>{typeof o === "string" ? o:o.label}</option>)}</select></label>)}
    {repositoryConfig.features?.seasons === true && <label>Season<select value={filters.season||""} onChange={e=>{setFilters(prev=>({...prev,season:e.target.value,format:"",event:""}));setPage(1);clearSelection();}}><option value="">All Seasons</option>{seasons.map(s=><option key={s.id} value={s.name}>{s.name}</option>)}</select></label>}
    {repositoryConfig.features?.formats === true && <label>Format<select value={filters.format||""} onChange={e=>{setFilters(prev=>({...prev,format:e.target.value,event:""}));setPage(1);clearSelection();}}><option value="">All Formats</option>{[...new Set(events.filter(e=>!filters.season||e.season===filters.season).map(e=>e.format).filter(Boolean))].sort((a,b)=>a.localeCompare(b)).map(v=><option key={v} value={v}>{v}</option>)}</select></label>}
    <label>Event<select value={filters.event||""} onChange={e=>{setFilters(prev=>({...prev,event:e.target.value}));setPage(1);clearSelection();}}><option value="">All Events</option>{[...new Set(events.filter(e=>(!filters.season||e.season===filters.season)&&(!filters.format||e.format===filters.format)).map(e=>e.event_name).filter(Boolean))].map(v=><option key={v}>{v}</option>)}</select></label>
    <label>Placement<select value={filters.placement||""} onChange={e=>{setFilters(prev=>({...prev,placement:e.target.value}));setPage(1);clearSelection();}}><option value="">All Placements</option>{[1,4,8,16].map(n=><option key={n} value={n===1?"Winner":`Top ${n}`}>{n===1?"Winner":`Top ${n}`}</option>)}</select></label>
    {config.filter(f=>!["placement","style","season","format","event"].includes(f.id) && f.filterable !== false).map(f=><label key={f.id}>{f.label}<select value={filters[f.id]||""} onChange={e=>{setFilters(prev=>({...prev,[f.id]:e.target.value}));setPage(1);clearSelection();}}><option value="">All</option>{(f.options||[]).map(o=><option key={typeof o === "string" ? o:o.value} value={typeof o === "string" ? o:o.value}>{typeof o === "string" ? o:o.label}</option>)}</select></label>)}
       <button type="button" className="repository-clear-filters" disabled={!hasActiveFilters} onClick={clearFilters}>Clear Filters</button>
     </div>
     {configError && <p role="alert" className="repository-error">{configError}</p>}
    {error && <p role="alert" className="repository-error">{error}</p>}
    {loading && <p>Loading repository…</p>}
    <div className="repository-results">{show.map(d=><section className="repository-entry" key={d.share_code}><button type="button" className="repository-entry-toggle" aria-expanded={expanded === d.share_code} onClick={()=>{const code=expanded === d.share_code?null:d.share_code;setExpanded(code);const url=new URL(window.location);if(code)url.searchParams.set("code",code);else url.searchParams.delete("code");window.history.replaceState({},"",url);}}><span className="repository-entry-info"><strong>{d.name}</strong>{[d.player_name, d.event_name, formatPlacement(d.metadata_json?.place ?? d.metadata_json?.placement)].filter(v=>v !== null && v !== undefined && String(v).trim() !== "").length > 0 && <small>{[d.player_name, d.event_name, formatPlacement(d.metadata_json?.place ?? d.metadata_json?.placement)].filter(v=>v !== null && v !== undefined && String(v).trim() !== "").join(" · ")}</small>}</span><span className="repository-entry-chevron" aria-hidden="true">{expanded === d.share_code?"▲":"▼"}</span></button>{expanded === d.share_code && (detail?.share_code === d.share_code ? <RepositoryPanel record={detail} cards={cards} settings={settings} columnConfig={columnConfig} groupBy={selectedGroup} mode={mode} previewWidth={previewWidth} onLoadInBuilder={onLoadInBuilder} canSubmit={canSubmit} role={role} events={events} repositoryConfig={repositoryConfig} onChanged={()=>{clearSelection();setRefresh(n=>n+1);}} />:<div className="repository-panel">Loading deck…</div>)}</section>)}</div>
    {submitOpen && <BulkDeckSubmission game={game} cards={activeCardsGame === game ? activeCards : cards} events={events} seasons={seasons} repositoryConfig={repositoryConfig} onClose={() => setSubmitOpen(false)} onCatalogChanged={() => setRefresh(value => value + 1)} onPublished={() => { setPage(1); setRefresh(value => value + 1); }} />}
    {result.total > PAGE_SIZE && <nav className="repository-pagination"><button disabled={page===1} onClick={()=>{setPage(p=>p-1);clearSelection();}}>Previous</button><span>Page {page} of {Math.ceil(result.total/PAGE_SIZE)}</span><button disabled={page*PAGE_SIZE>=result.total} onClick={()=>{setPage(p=>p+1);clearSelection();}}>Next</button></nav>}
  </main>;
}
