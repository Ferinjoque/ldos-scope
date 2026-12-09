export interface LegendSlot {
  /** Left edge of the swatch, from the start of the strip. */
  x: number;
  row: number;
  /** The label as drawn, shortened with an ellipsis if it would not fit. */
  text: string;
}

export interface LegendLayout {
  slots: LegendSlot[];
  rows: number;
}

/**
 * Lays legend entries left to right in a strip `width` wide, starting a new
 * row when the next entry would overflow. Each entry is a `swatch`-wide line,
 * a `gap`, then the label; entries are `between` apart.
 */
export function layoutLegend(
  labels: string[],
  width: number,
  measure: (s: string) => number,
  swatch = 20,
  gap = 6,
  between = 18,
): LegendLayout {
  const room = Math.max(0, width - swatch - gap);
  const slots: LegendSlot[] = [];
  let x = 0;
  let row = 0;
  for (const label of labels) {
    const text = fit(label, room, measure);
    const w = swatch + gap + measure(text);
    if (x > 0 && x + w > width) {
      row++;
      x = 0;
    }
    slots.push({ x, row, text });
    x += w + between;
  }
  return { slots, rows: labels.length ? row + 1 : 0 };
}

function fit(label: string, room: number, measure: (s: string) => number): string {
  if (measure(label) <= room) return label;
  let lo = 0;
  let hi = label.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measure(label.slice(0, mid).trimEnd() + '…') <= room) lo = mid;
    else hi = mid - 1;
  }
  return label.slice(0, lo).trimEnd() + '…';
}
