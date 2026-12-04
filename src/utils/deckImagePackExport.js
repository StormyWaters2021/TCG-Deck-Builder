import { fetchGameConfig } from "./gameConfigLoader";
import JSZip from "jszip";
import { getCardImageUrl } from "./deckExportHelpers";

async function fetchGameGuid(settings) {
  const gameName = settings.gameName || settings.game || "";
  const resp = await fetchGameConfig(gameName, "octgn.json");
  if (!resp.ok) throw new Error("OCTGN settings not found.");
  const config = await resp.json();
  if (!config.gameGuid) throw new Error("Missing gameGuid in octgn.json");
  return config.gameGuid;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function safeName(value, fallback = "Unnamed") {
  let name = String(value ?? "").normalize("NFC").replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, "_").trim().replace(/[. ]+$/, "");
  if (!name) name = fallback;
  if (/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name)) name = `_${name}`;
  return name;
}

export function buildImageWorkItems(cards, settings, format, gameGuid, folders = false) {
  const entries = [], missing = [], seen = new Set(), paths = new Set();
  const folderNames = new Map(), usedFolders = new Set();
  const unique = (stem, extension, used, prefix = "") => {
    let candidate = `${prefix}${stem}${extension}`, n = 2;
    while (used.has(candidate.toLowerCase())) candidate = `${prefix}${stem} (${n++})${extension}`;
    used.add(candidate.toLowerCase());
    return candidate;
  };
  for (const card of cards || []) {
    if (!card) continue;
    const label = `${card.name || "(Unnamed)"} (${card.id || "no-id"})`;
    if (format === "octgn" && !card.set_id) {
      missing.push(`${label}: missing OCTGN set ID`);
      continue;
    }
    const images = [{ image: card.image }, ...(Array.isArray(card.alternates) ? card.alternates : [])];
    for (const face of images) {
      const image = face?.image;
      if (typeof image !== "string" || !image.trim()) {
        missing.push(`${label}: missing image filename${face?.type ? ` (${face.type})` : ""}`);
        continue;
      }
      let path;
      if (format === "octgn") {
        path = `${gameGuid}/Sets/${card.set_id}/Cards/${image}`;
        if (seen.has(path)) continue;
        seen.add(path);
      } else {
        const property = settings.imagePackCardIdentifier;
        const raw = property && Object.prototype.hasOwnProperty.call(card, property) ? card[property] : null;
        const identifier = (typeof raw === "string" || typeof raw === "number") && String(raw).trim() ? safeName(raw) : "";
        const stem = safeName(`${identifier ? `${identifier} - ` : ""}${card.name || "Unnamed"}`);
        const extension = image.match(/\.[a-z0-9]{1,8}$/i)?.[0] || "";
        let prefix = "";
        if (folders) {
          const set = String(card.Set || card.set_id || "Unknown Set");
          if (!folderNames.has(set)) folderNames.set(set, unique(safeName(set), "", usedFolders));
          prefix = `${folderNames.get(set)}/`;
        }
        const key = JSON.stringify([prefix, stem, extension, image]);
        if (seen.has(key)) continue;
        seen.add(key);
        path = unique(stem, extension, paths, prefix);
      }
      entries.push({ image, path, label: `${label}${face?.type ? ` (${face.type})` : ""}` });
    }
  }
  return { entries, missing };
}

function checkCancelled(cancelRef) {
  if (cancelRef?.current || cancelRef?.signal?.aborted) throw new DOMException("Export cancelled", "AbortError");
}

function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException("Export cancelled", "AbortError"));
    const timer = setTimeout(() => { signal?.removeEventListener("abort", abort); resolve(); }, ms);
    function abort() { clearTimeout(timer); reject(new DOMException("Export cancelled", "AbortError")); }
    signal?.addEventListener("abort", abort, { once: true });
  });
}

async function validateImage(blob) {
  if (!blob.size || /^(text\/|application\/(json|xml|xhtml\+xml))/i.test(blob.type)) return false;
  const b = new Uint8Array(await blob.slice(0, 64).arrayBuffer());
  const ascii = (offset, length) => String.fromCharCode(...b.slice(offset, offset + length));
  return (b[0] === 255 && b[1] === 216 && b[2] === 255) ||
    (b[0] === 137 && ascii(1, 3) === "PNG" && b[4] === 13 && b[5] === 10 && b[6] === 26 && b[7] === 10) ||
    ["GIF87a", "GIF89a"].includes(ascii(0, 6)) ||
    (ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") ||
    ascii(0, 2) === "BM" || ["II*\0", "MM\0*"].includes(ascii(0, 4)) ||
    (ascii(4, 4) === "ftyp" && /avif|avis|heic|heix|mif1/.test(ascii(8, 56))) ||
    (blob.type === "image/svg+xml" && /<svg(?:\s|>)/i.test(await blob.text()));
}

async function fetchImage(url, cancelRef) {
  for (let attempt = 0; attempt < 3; attempt++) {
    checkCancelled(cancelRef);
    try {
      const resp = await fetch(url, { mode: "cors", signal: cancelRef?.signal });
      if (!resp.ok) {
        const error = new Error(`HTTP ${resp.status}`);
        error.permanent = resp.status < 500 && ![408, 425, 429].includes(resp.status);
        throw error;
      }
      const blob = await resp.blob();
      if (!await validateImage(blob)) throw new Error("Invalid image response");
      checkCancelled(cancelRef);
      return blob;
    } catch (error) {
      checkCancelled(cancelRef);
      if (error.permanent || attempt === 2) throw error;
      await delay(300 * 2 ** attempt, cancelRef?.signal);
    }
  }
}

export async function exportImagePack(cards, settings, game, filenameOverride, onProgress, cancelRef, options = {}) {
  const format = options.format || "octgn";
  const report = options.onResult || ((result) => alert(result.message));
  let missing = [];
  try {
    checkCancelled(cancelRef);
    if (!cards?.length) throw new Error("No cards found for this game.");
    const gameGuid = format === "octgn" ? await fetchGameGuid(settings) : null;
    checkCancelled(cancelRef);
    const work = buildImageWorkItems(cards, settings, format, gameGuid, options.folders);
    const { entries } = work;
    missing = work.missing;
    if (!entries.length) throw new Error("No card images found for this game.");
    const groups = new Map();
    for (const entry of entries) {
      const url = getCardImageUrl({ image: entry.image }, game);
      if (!groups.has(url)) groups.set(url, []);
      groups.get(url).push(entry);
    }
    const jobs = [...groups];
    const zip = new JSZip();
    let next = 0, completed = 0, added = 0;
    onProgress?.(0, entries.length, "download");
    async function worker() {
      while (next < jobs.length) {
        if (cancelRef?.current || cancelRef?.signal?.aborted) return;
        const [url, targets] = jobs[next++];
        try {
          if (!url) throw new Error("No image URL");
          const blob = await fetchImage(url, cancelRef);
          for (const entry of targets) { zip.file(entry.path, blob); added++; }
        } catch (error) {
          if (cancelRef?.current || cancelRef?.signal?.aborted) return;
          for (const entry of targets) missing.push(`${entry.label}: ${error.message}`);
        }
        completed += targets.length;
        onProgress?.(completed, entries.length, "download");
      }
    }
    await Promise.all(Array.from({ length: Math.min(8, jobs.length) }, worker));
    checkCancelled(cancelRef);
    if (!added) throw new Error("No images could be fetched for this game.");
    onProgress?.(0, 100, "zip");
    const blob = await zip.generateAsync({ type: "blob", compression: "STORE" }, ({ percent }) => {
      if (!cancelRef?.current && !cancelRef?.signal?.aborted) onProgress?.(Math.floor(percent), 100, "zip");
    });
    checkCancelled(cancelRef);
    const gameBase = (settings.gameName || settings.game || "images").replace(/[^a-zA-Z0-9-_]+/g, "_");
    downloadBlob(blob, filenameOverride || (format === "octgn" ? `${gameBase}_image_pack.o8c` : `${gameBase}_named_images.zip`));
    if (missing.length) report({ added, missing, message: `Exported ${added} images, but the following were missing and were not included:\n\n${missing.join("\n")}` });
  } catch (error) {
    if (!cancelRef?.current && !cancelRef?.signal?.aborted) report({ added: 0, missing, error: error.message, message: `Image pack export failed: ${error.message}${missing.length ? `\n\n${missing.join("\n")}` : ""}` });
  }
}

export async function exportDeckO8c(cards, settings, game, filenameOverride, onProgress, cancelRef, options = {}) {
  return exportImagePack(cards, settings, game, filenameOverride, onProgress, cancelRef, { ...options, format: "octgn" });
}
