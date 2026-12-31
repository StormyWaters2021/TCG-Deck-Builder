import test from "node:test";
import assert from "node:assert/strict";
import { fetchGameConfig } from "./gameConfigLoader.js";
import { buildCardImageUrl, getGameImageVersion } from "./cardImageUrl.mjs";

test("remote game settings update image versions at runtime and preserve fallback behavior", async () => {
  const originalFetch = globalThis.fetch;
  const game = "wwe-raw-deal";
  const otherGame = "dbz-score";
  const image = "test.jpg";
  const calls = [];
  let revision = "20261231";
  let failRemote = false;
  globalThis.fetch = async (url, options) => {
    calls.push({ url, cache: options.cache });
    if (failRemote && url.startsWith("https://raw.githubusercontent.com/")) {
      return new Response(null, { status: 503 });
    }
    const gameName = url.includes(otherGame) ? otherGame : game;
    const data = { gameName };
    if (url.startsWith("https://raw.githubusercontent.com/") && gameName === game) data.imageVersion = revision;
    return new Response(JSON.stringify(data), { headers: { "content-type": "application/json" } });
  };
  try {
    const response = await fetchGameConfig(game, "settings.json");
    assert.equal((await response.json()).imageVersion, "20261231");
    assert.equal(buildCardImageUrl(game, image), `https://tcgbuilder.net/images/${game}/${image}?v=20261231`);
    assert.equal(calls[0].cache, "no-cache");
    assert.match(calls[0].url, /TCG-Builder-Data\/main\/games\/wwe-raw-deal\/settings\.json$/);
    await fetchGameConfig(otherGame, "settings.json");
    assert.equal(getGameImageVersion(otherGame), "");
    assert.equal(getGameImageVersion(game), "20261231");
    revision = "20261231-02";
    await fetchGameConfig(game, "settings.json");
    assert.equal(getGameImageVersion(game), revision);
    failRemote = true;
    await fetchGameConfig(game, "settings.json");
    assert.equal(calls.at(-1).url, "/games/wwe-raw-deal/settings.json");
    assert.equal(buildCardImageUrl(game, image), `https://tcgbuilder.net/images/${game}/${image}`);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
