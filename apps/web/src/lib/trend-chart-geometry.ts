export interface ChartSeriesInput {
  label: string;
  /** Value per day index; null where the day has no point. */
  values: readonly (number | null)[];
}

export interface ChartGeometry {
  width: number;
  height: number;
  plot: { left: number; right: number; top: number; bottom: number };
  ticks: Array<{ value: number; y: number }>;
  x: (index: number) => number;
  y: (value: number) => number;
  paths: string[];
  /** Last drawn point of each line, with the y its value label sits at. */
  ends: Array<{ x: number; y: number; labelY: number; value: number } | null>;
}

/** A step from the 1-2-5 series that yields three to five gridlines over the range. */
export function niceStep(range: number): number {
  if (!(range > 0)) return 1;
  const rough = range / 3;
  const power = 10 ** Math.floor(Math.log10(rough));
  const unit = rough / power;
  return (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10) * power;
}

const END_LABEL_GAP = 16;

export function chartGeometry(series: readonly ChartSeriesInput[], dayCount: number, width = 640, height = 220): ChartGeometry {
  const plot = { left: 46, right: width - 62, top: 14, bottom: height - 26 };
  const values = series.flatMap(item => item.values.filter((value): value is number => value !== null));
  const low = values.length ? Math.min(...values) : 0;
  const high = values.length ? Math.max(...values) : 1;
  // A flat line still gets a band to sit in, a tenth of its value either side.
  const step = niceStep(high - low || Math.max(high * 0.2, 1));
  const floor = Math.max(0, Math.floor(low / step) * step);
  const ceiling = Math.max(Math.ceil(high / step) * step, floor + step);
  const x = (index: number) => dayCount <= 1 ? plot.left : plot.left + (plot.right - plot.left) * index / (dayCount - 1);
  const y = (value: number) => plot.bottom - (plot.bottom - plot.top) * (value - floor) / (ceiling - floor);
  const ticks: ChartGeometry["ticks"] = [];
  for (let value = floor; value <= ceiling + step / 1000; value += step) ticks.push({ value: Number(value.toPrecision(12)), y: y(value) });
  const paths = series.map(item => item.values
    .map((value, index) => value === null ? null : `${x(index).toFixed(1)},${y(value).toFixed(1)}`)
    .filter((point): point is string => point !== null)
    .map((point, index) => `${index ? "L" : "M"}${point}`).join(""));
  const ends: ChartGeometry["ends"] = series.map((item) => {
    for (let index = item.values.length - 1; index >= 0; index--) {
      const value = item.values[index];
      if (value !== null && value !== undefined) return { x: x(index), y: y(value), labelY: y(value), value };
    }
    return null;
  });
  // Two lines ending close together would print their values on top of each other: move the
  // labels apart, each by half the shortfall, and keep both inside the plot.
  const [first, second] = ends;
  if (first && second && Math.abs(first.labelY - second.labelY) < END_LABEL_GAP) {
    const upper = first.y <= second.y ? first : second;
    const lower = upper === first ? second : first;
    const middle = Math.min(Math.max((upper.y + lower.y) / 2, plot.top + END_LABEL_GAP / 2), plot.bottom - END_LABEL_GAP / 2);
    upper.labelY = middle - END_LABEL_GAP / 2;
    lower.labelY = middle + END_LABEL_GAP / 2;
  }
  return { width, height, plot, ticks, x, y, paths, ends };
}

/** The day index nearest to a pointer position inside the plot. */
export function nearestIndex(pointerX: number, geometry: Pick<ChartGeometry, "plot">, dayCount: number): number {
  if (dayCount <= 1) return 0;
  const ratio = (pointerX - geometry.plot.left) / (geometry.plot.right - geometry.plot.left);
  return Math.min(dayCount - 1, Math.max(0, Math.round(ratio * (dayCount - 1))));
}
