// Determine the bottom of each compact stack and the earliest safe start of
// the next row. Overlap is measured against the actual height of each card.
export function getCompactRowBounds(
  row,
  y,
  {
    cardWidth,
    cardHeight,
    verticalOffsetFactor,
    horizontalStackVerticalOffsetFactor,
    rowShiftFactor,
    horizontalRowShiftFactor = rowShiftFactor,
  },
) {
  let lowest = y;
  let nextRowStart = y;

  for (const item of row) {
    const isHorizontal =
      item.horizontalStack || item.card.Orientation === "Horizontal";
    const itemHeight = isHorizontal ? cardWidth : cardHeight;
    const stackQuantity = item.horizontalStack ? item.stackQty : item.qty;
    const offsetFactor = item.horizontalStack
      ? horizontalStackVerticalOffsetFactor
      : verticalOffsetFactor;
    const shiftFactor = isHorizontal ? horizontalRowShiftFactor : rowShiftFactor;

    const verticalCardOffset = Math.round(itemHeight * offsetFactor);
    const bottom = y + (stackQuantity - 1) * verticalCardOffset + itemHeight;

    lowest = Math.max(lowest, bottom);
    nextRowStart = Math.max(nextRowStart, bottom - itemHeight * shiftFactor);
  }

  return { lowest, nextRowStart: Math.round(nextRowStart) };
}
