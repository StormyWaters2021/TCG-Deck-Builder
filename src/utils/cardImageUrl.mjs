const IMAGE_ROOT = "https://tcgbuilder.net/images";
const MOBILE_ROOT = "https://tcgbuilder.net/cdn-cgi/image/width=400,fit=scale-down,quality=80,format=webp";
const gameImageVersions = new Map();

export function setGameImageVersion(game, version) {
  const value = typeof version === "string" ? version.trim() : "";
  if (value) gameImageVersions.set(game, value);
  else gameImageVersions.delete(game);
}

export function getGameImageVersion(game) {
  return gameImageVersions.get(game) || "";
}

export function buildCardImageUrl(game, filename, version = getGameImageVersion(game)) {
  if (!filename) return null;
  const original = `${IMAGE_ROOT}/${game}/${filename}`;
  if (typeof version !== "string" || !version.trim()) return original;
  const url = new URL(original);
  url.searchParams.set("v", version.trim());
  return url.href;
}

export function buildMobileCardImageUrl(original) {
  return original ? `${MOBILE_ROOT}/${original}` : original;
}
