import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCardImageUrl, buildMobileCardImageUrl, getGameImageVersion, setGameImageVersion,
} from "./cardImageUrl.mjs";

const game = "wwe-raw-deal";
const otherGame = "dbz-score";
const filename = "ed49c5f1-a599-989c-7928-d24a9d40441e.jpg";
const original = `https://tcgbuilder.net/images/${game}/${filename}`;

test("games without a version retain exact original image URLs", () => {
  setGameImageVersion(game, undefined);
  assert.equal(buildCardImageUrl(game, filename), original);
  assert.equal(buildCardImageUrl(game, null), null);
});

test("image versions apply independently to every image in one game", () => {
  setGameImageVersion(game, "20261231");
  setGameImageVersion(otherGame, "20261230");
  assert.equal(buildCardImageUrl(game, filename), original + "?v=20261231");
  assert.equal(buildCardImageUrl(game, "alternate.png"), `https://tcgbuilder.net/images/${game}/alternate.png?v=20261231`);
  assert.equal(buildCardImageUrl(otherGame, filename), `https://tcgbuilder.net/images/${otherGame}/${filename}?v=20261230`);
  setGameImageVersion(game, "20261231-02");
  assert.equal(buildCardImageUrl(game, filename), original + "?v=20261231-02");
  assert.equal(getGameImageVersion(otherGame), "20261230");
});

test("a missing or empty configuration restores the unversioned URL", () => {
  setGameImageVersion(game, "20261231");
  setGameImageVersion(game, "");
  assert.equal(buildCardImageUrl(game, filename), original);
  setGameImageVersion(game, "20261231");
  setGameImageVersion(game, null);
  assert.equal(buildCardImageUrl(game, filename), original);
});

test("versioning retains existing parameters and fragments and safely encodes revisions", () => {
  const url = new URL(buildCardImageUrl(game, filename + "?source=original&v=old#front", "build & 2"));
  assert.equal(url.searchParams.get("source"), "original");
  assert.deepEqual(url.searchParams.getAll("v"), ["build & 2"]);
  assert.equal(url.hash, "#front");
});

test("mobile transformations use the same versioned source as the original fallback", () => {
  setGameImageVersion(game, "20261231-02");
  const versioned = buildCardImageUrl(game, filename);
  assert.equal(
    buildMobileCardImageUrl(versioned),
    "https://tcgbuilder.net/cdn-cgi/image/width=400,fit=scale-down,quality=80,format=webp/" + versioned
  );
  assert.equal(buildMobileCardImageUrl(null), null);
});
