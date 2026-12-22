import test from "node:test";
import assert from "node:assert/strict";
import { getCompactRowBounds } from "./compactImageLayout.mjs";

const options = {
  cardWidth: 180,
  cardHeight: 252,
  verticalOffsetFactor: 0.18,
  horizontalStackVerticalOffsetFactor: 0.4,
  rowShiftFactor: 0.7,
  horizontalRowShiftFactor: 0.6,
};
const portrait = (qty) => ({ card: { Orientation: "Vertical" }, qty });
const landscape = (qty) => ({ card: { Orientation: "Horizontal" }, qty });
const stack = (stackQty) => ({ horizontalStack: true, stackQty });

test("portrait-only rows retain original compact spacing", () => {
  const y = 100;
  const { lowest, nextRowStart } = getCompactRowBounds(
    [portrait(1), portrait(3)], y, options,
  );
  assert.equal(lowest, y + 2 * 45 + 252);
  assert.equal(nextRowStart, Math.round(lowest - 252 * 0.7));
});

test("three landscape cards expose the final card's full 72px strip", () => {
  const y = 100;
  const { lowest, nextRowStart } = getCompactRowBounds(
    [stack(3), stack(1)], y, options,
  );
  assert.equal(lowest, y + 2 * 72 + 180);
  assert.equal(nextRowStart - (y + 2 * 72), 72);
  assert.equal(nextRowStart, Math.round(lowest - 252 * 0.43));
});

test("a row of single horizontal cards cannot be almost covered", () => {
  const y = 100;
  const { lowest, nextRowStart } = getCompactRowBounds(
    [stack(1)], y, options,
  );
  assert.equal(lowest, 280);
  assert.equal(nextRowStart, 172);
});

test("unstacked landscape cards also use their actual image height", () => {
  const y = 100;
  const { lowest, nextRowStart } = getCompactRowBounds(
    [landscape(3)], y, options,
  );
  assert.equal(lowest, y + 2 * 32 + 180);
  assert.equal(nextRowStart - (y + 2 * 32), 72);
});

test("mixed orientation rows satisfy the spacing of every stack", () => {
  const y = 100;
  const { lowest, nextRowStart } = getCompactRowBounds(
    [portrait(2), stack(2)], y, options,
  );
  assert.equal(lowest, y + 45 + 252);
  assert.equal(nextRowStart, 244);
  assert.ok(nextRowStart - (y + 45) >= Math.round(252 * 0.3));
  assert.equal(nextRowStart - (y + 72), 72);
});

test("games without an explicit horizontal factor use the normal factor", () => {
  const { horizontalRowShiftFactor, ...legacyOptions } = options;
  const { nextRowStart } = getCompactRowBounds([stack(1)], 100, legacyOptions);
  assert.equal(nextRowStart, 100 + 180 * 0.3);
});
