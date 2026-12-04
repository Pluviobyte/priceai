"use client";

import { useMemo, useState, type KeyboardEvent, type PointerEvent } from "react";
import { chartGeometry, nearestIndex } from "@/lib/trend-chart-geometry";

export interface TrendChartSeries {
  label: string;
  /** Median per entry of `days`; null where that day has no point. */
  values: (number | null)[];
  counts: (number | null)[];
}

const yuan = (value: number) => `¥${value.toLocaleString("zh-CN", { maximumFractionDigits: value < 100 ? 2 : 0 })}`;
const shortDay = (day: string) => `${Number(day.slice(5, 7))}月${Number(day.slice(8, 10))}日`;

/**
 * Daily median prices, at most two lines. Hovering or arrowing along the plot reads every
 * series at one day; the same numbers are in the table below for readers who cannot hover.
 */
export function PriceTrendChart({ days, series, title }: { days: string[]; series: TrendChartSeries[]; title: string }) {
  const geometry = useMemo(() => chartGeometry(series, days.length), [series, days.length]);
  const [active, setActive] = useState<number | null>(null);
  const { plot, width, height } = geometry;

  const onMove = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setActive(nearestIndex((event.clientX - box.left) * width / box.width, geometry, days.length));
  };
  const onKey = (event: KeyboardEvent<SVGSVGElement>) => {
    const step = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    if (!step) return;
    event.preventDefault();
    setActive(current => Math.min(days.length - 1, Math.max(0, (current ?? days.length - 1) + step)));
  };
  // The tooltip sits beside the crosshair and flips to its left past the middle of the plot.
  const activeX = active === null ? 0 : geometry.x(active);
  const flip = activeX > (plot.left + plot.right) / 2;

  return <div className="priceai-trend-chart">
    {series.length > 1 ? <ul className="priceai-trend-legend">{series.map((item, index) => <li key={item.label}><i className={`series-${index + 1}`} aria-hidden="true" />{item.label}</li>)}</ul> : null}
    <div className="priceai-trend-plot">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={title} tabIndex={0}
        onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setActive(null)} onFocus={() => setActive(current => current ?? days.length - 1)} onBlur={() => setActive(null)} onKeyDown={onKey}>
        {geometry.ticks.map(tick => <g key={tick.value}>
          <line className="grid" x1={plot.left} x2={plot.right} y1={tick.y} y2={tick.y} />
          <text className="tick" x={plot.left - 8} y={tick.y} textAnchor="end" dominantBaseline="middle">{yuan(tick.value)}</text>
        </g>)}
        <text className="tick" x={plot.left} y={height - 6} textAnchor="start">{shortDay(days[0]!)}</text>
        <text className="tick" x={plot.right} y={height - 6} textAnchor="end">{shortDay(days[days.length - 1]!)}</text>
        {active !== null ? <line className="crosshair" x1={activeX} x2={activeX} y1={plot.top} y2={plot.bottom} /> : null}
        {geometry.paths.map((path, index) => <path key={series[index]!.label} className={`line series-${index + 1}`} d={path} />)}
        {geometry.ends.map((end, index) => end ? <g key={series[index]!.label}>
          <circle className={`dot series-${index + 1}`} cx={end.x} cy={end.y} r={4} />
          <text className="end-label" x={end.x + 9} y={end.labelY} dominantBaseline="middle">{yuan(end.value)}</text>
        </g> : null)}
        {active !== null ? series.map((item, index) => {
          const value = item.values[active];
          return value === null || value === undefined ? null : <circle key={item.label} className={`dot series-${index + 1}`} cx={activeX} cy={geometry.y(value)} r={4} />;
        }) : null}
      </svg>
      {active !== null ? <div className={`priceai-trend-tooltip${flip ? " is-flipped" : ""}`} style={{ left: `${activeX / width * 100}%` }} role="status">
        <time>{shortDay(days[active]!)}</time>
        {series.map((item, index) => {
          const value = item.values[active];
          return <p key={item.label}><i className={`series-${index + 1}`} aria-hidden="true" /><b>{value === null || value === undefined ? "样本不足" : yuan(value)}</b><span>{item.label}{item.counts[active] ? ` · ${item.counts[active]} 条` : ""}</span></p>;
        })}
      </div> : null}
    </div>
    <details className="priceai-trend-table">
      <summary>查看每日数据</summary>
      <table>
        <thead><tr><th scope="col">日期</th>{series.map(item => <th scope="col" key={`${item.label}-median`}>{item.label}中位价</th>)}{series.map(item => <th scope="col" key={`${item.label}-count`}>{item.label}样本</th>)}</tr></thead>
        <tbody>{days.map((day, index) => <tr key={day}><th scope="row">{day}</th>{series.map(item => <td key={`${item.label}-median`}>{item.values[index] === null ? "—" : yuan(item.values[index]!)}</td>)}{series.map(item => <td key={`${item.label}-count`}>{item.counts[index] ?? "—"}</td>)}</tr>)}</tbody>
      </table>
    </details>
  </div>;
}
