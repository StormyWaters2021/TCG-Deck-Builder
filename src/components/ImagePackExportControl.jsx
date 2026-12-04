import React, { useEffect, useMemo, useRef, useState } from "react";
import AppModal from "./AppModal";
import { exportImagePack } from "../utils/deckImagePackExport";

function ImagePackExportControl({
  settings,
  cards,
  allCards,
  exportDeckO8c,
  game,
  buttonClass,
}) {
  const octgnEnabled = !!settings.imagePackExport;
  const namedEnabled = !!settings.namedImagePackExport;

  const [imagePackProgress, setImagePackProgress] = useState(null);
  const [showSetSelector, setShowSetSelector] = useState(false);
  const [selectedSetNames, setSelectedSetNames] = useState(new Set());
  const [setSelectorError, setSetSelectorError] = useState("");
  const activeExport = useRef(null);
  const [exportResult, setExportResult] = useState(null);
  const [copyStatus, setCopyStatus] = useState("");
  const [formatChoice, setFormatChoice] = useState("octgn");
  const [folders, setFolders] = useState(true);
  const format = octgnEnabled && namedEnabled ? formatChoice : namedEnabled ? "named" : "octgn";
  useEffect(() => {
    setImagePackProgress(null);
    setExportResult(null);
    setShowSetSelector(false);
    setSelectedSetNames(new Set());
    return () => {
      activeExport.current?.controller.abort();
      activeExport.current = null;
    };
  }, [game]);

  const imagePackCards = allCards && allCards.length ? allCards : cards;

  const setsByName = useMemo(() => {
    const map = new Map();
    for (const card of imagePackCards || []) {
      if (!card || !card.Set) continue;
      if (!map.has(card.Set)) map.set(card.Set, new Set());
      if (card.set_id) map.get(card.Set).add(card.set_id);
    }
    return map;
  }, [imagePackCards]);

  const setNames = useMemo(
    () => Array.from(setsByName.keys()).sort(),
    [setsByName],
  );

  async function handleExport() {
    if (activeExport.current) return;
    if (!setNames.some(name => selectedSetNames.has(name))) {
      setSetSelectorError("Please select at least one set.");
      return;
    }

    const allowedSetIds = new Set();
    for (const setName of selectedSetNames) {
      const ids = setsByName.get(setName);
      if (!ids) continue;
      for (const id of ids) {
        allowedSetIds.add(id);
      }
    }

    const filteredCards = imagePackCards.filter((card) =>
      card && ((card.set_id && allowedSetIds.has(card.set_id)) || (!card.set_id && selectedSetNames.has(card.Set))),
    );

    if (filteredCards.length === 0) {
      setSetSelectorError("No cards found for the selected sets.");
      return;
    }

    setShowSetSelector(false);
    const run = { controller: new AbortController() };
    activeExport.current = run;
    const cancelRef = { signal: run.controller.signal, get current() { return run.controller.signal.aborted; } };
    setImagePackProgress({ current: 0, total: 0, stage: "prepare" });
    setCopyStatus("");
    const onResult = (result) => {
      if (activeExport.current === run && !cancelRef.current) setExportResult(result);
    };
    try {
      const progress = (current, total, stage) => {
        if (activeExport.current === run && !cancelRef.current) setImagePackProgress({ current, total, stage });
      };
      if (format === "octgn") {
        await exportDeckO8c(filteredCards, settings, game, undefined, progress, cancelRef, { onResult });
      } else {
        await exportImagePack(filteredCards, settings, game, undefined, progress, cancelRef, { format, folders, onResult });
      }
    } catch (error) {
      onResult({ added: 0, missing: [], error: error.message, message: `Image pack export failed: ${error.message}` });
    } finally {
      if (activeExport.current === run) {
        activeExport.current = null;
        setImagePackProgress(null);
        setSetSelectorError("");
      }
    }
  }

  function closeSelector() {
    setSetSelectorError("");
    setShowSetSelector(false);
  }

  if (!octgnEnabled && !namedEnabled) return null;

  return (
    <>
      <AppModal
        open={!!exportResult}
        title={exportResult?.error ? "Image Pack Export Failed" : "Image Pack Exported with Warnings"}
        onClose={() => setExportResult(null)}
        actions={[
          { label: "Copy Details", onClick: async () => {
            try {
              await navigator.clipboard.writeText(exportResult.message);
              setCopyStatus("Copied to clipboard.");
            } catch {
              setCopyStatus("Could not copy. You can select and copy the details below.");
            }
          } },
          { label: "OK", primary: true, onClick: () => setExportResult(null) },
        ]}
      >
        {exportResult && (
          <div style={{ minWidth: 0 }}>
            {exportResult.error ? (
              <p style={{ overflowWrap: "anywhere" }}>{exportResult.error}</p>
            ) : (
              <p>Your image pack was downloaded, but some images could not be included.</p>
            )}
            <div style={{ display: "flex", gap: "1em", flexWrap: "wrap", marginBottom: "0.75em" }}>
              <span><strong>{exportResult.added.toLocaleString()}</strong> exported</span>
              <span><strong>{exportResult.missing.length.toLocaleString()}</strong> missing / skipped</span>
            </div>
            {exportResult.missing.length > 0 && (
              <div style={{ maxHeight: "min(36vh, 280px)", overflowY: "auto", border: "1px solid currentColor", borderRadius: 6, padding: "0.6em", fontSize: "0.85em", overflowWrap: "anywhere" }}>
                {exportResult.missing.map((detail, index) => {
                  const split = detail.lastIndexOf("): ");
                  const name = split >= 0 ? detail.slice(0, split + 1) : detail;
                  const reason = split >= 0 ? detail.slice(split + 3) : "";
                  return (
                    <div key={index} style={{ padding: "0.45em 0", borderBottom: index + 1 < exportResult.missing.length ? "1px solid rgba(128,128,128,0.3)" : undefined }}>
                      <strong>{name}</strong>
                      {reason && <div style={{ opacity: 0.8 }}>{reason}</div>}
                    </div>
                  );
                })}
              </div>
            )}
            {copyStatus && <p role="status" style={{ fontSize: "0.85em" }}>{copyStatus}</p>}
          </div>
        )}
      </AppModal>
      <AppModal
        open={showSetSelector}
        title="Select Sets for Image Pack"
        message={null}
        onClose={closeSelector}
        actions={[
          {
            label: "All",
            onClick: () => {
              setSelectedSetNames(new Set(setNames));
              setSetSelectorError("");
            },
          },
          {
            label: "None",
            onClick: () => {
              setSelectedSetNames(new Set());
              setSetSelectorError("");
            },
          },
          {
            label: "Export",
            primary: true,
            onClick: handleExport,
          },
          {
            label: "Cancel",
            onClick: closeSelector,
          },
        ]}
      >
        {octgnEnabled && namedEnabled && (
          <label style={{ display: "block", marginBottom: "0.75em" }}>
            Export format{" "}
            <select value={format} onChange={e => { setFormatChoice(e.target.value); setSetSelectorError(""); }}>
              <option value="octgn">OCTGN Image Pack (.o8c)</option>
              <option value="named">Named Card Images (.zip)</option>
            </select>
          </label>
        )}
        {format === "named" && (
          <label style={{ display: "block", marginBottom: "0.75em" }}>
            <input type="checkbox" checked={folders} onChange={e => setFolders(e.target.checked)} /> Organize images into set folders
          </label>
        )}
        <div
          style={{
            maxHeight: 240,
            overflowY: "auto",
            marginBottom: "1em",
          }}
        >
          {setNames.map((name) => (
            <label key={name} style={{ display: "block", marginBottom: "0.35em" }}>
              <input
                type="checkbox"
                checked={selectedSetNames.has(name)}
                onChange={() => {
                  setSelectedSetNames((prev) => {
                    const next = new Set(prev);
                    next.has(name) ? next.delete(name) : next.add(name);
                    return next;
                  });
                  setSetSelectorError("");
                }}
              />{" "}
              {name}
            </label>
          ))}
        </div>

        {!!setSelectorError && (
          <div
            style={{
              marginBottom: "0.75em",
              padding: "0.6em 0.75em",
              borderRadius: "6px",
              background: "rgba(180, 40, 40, 0.18)",
              border: "1px solid rgba(255, 120, 120, 0.35)",
              color: "#ffd7d7",
              fontSize: "0.95em",
            }}
          >
            {setSelectorError}
          </div>
        )}
      </AppModal>

      {imagePackProgress === null ? (
		<button
		  className={buttonClass}
		  type="button"
		  onClick={() => {
			if (selectedSetNames.size === 0) {
			  setSelectedSetNames(new Set(setNames));
			}
			setSetSelectorError("");
			setShowSetSelector(true);
		  }}
		>
		  Image Pack
		</button>
      ) : (
        <button
          className={buttonClass}
          type="button"
          style={{
            position: "relative",
            padding: undefined,
            minHeight: undefined,
            overflow: "hidden",
            cursor: "pointer",
          }}
          title="Click to cancel"
          onClick={() => {
            activeExport.current?.controller.abort();
            setImagePackProgress(prev => prev ? { ...prev, stage: "cancel" } : prev);
          }}
        >
          <span
            style={{
              zIndex: 2,
              position: "relative",
              display: "block",
              width: "100%",
              fontSize: 13,
              color: "inherit",
              fontFamily: "inherit",
              textAlign: "center",
              userSelect: "none",
            }}
          >
            {imagePackProgress.stage === "cancel" ? "Cancelling…" : imagePackProgress.stage === "prepare" ? "Preparing…" : imagePackProgress.stage === "zip" ? `Building ZIP — ${imagePackProgress.current}%` : `${imagePackProgress.current} / ${imagePackProgress.total}`}
            <br />
            <span style={{ color: "#b00", fontWeight: 600 }}>
              (Click to Cancel)
            </span>
          </span>
          <div
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              width: `${(imagePackProgress.current / Math.max(1, imagePackProgress.total)) * 100}%`,
              height: "100%",
              background: "linear-gradient(90deg, #42b0ff 0%, #1357c4 100%)",
              opacity: 0.55,
              borderRight: "2px solid #3887fa",
              boxShadow: "0 0 5px #3182ceaa",
              transition: "width 0.2s",
            }}
          />
        </button>
      )}
    </>
  );
}

export default ImagePackExportControl;