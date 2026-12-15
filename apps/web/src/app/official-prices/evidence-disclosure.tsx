"use client";

import Link from "next/link";
import { useState } from "react";
import type { EvidenceLine } from "@/lib/official-evidence";
import styles from "./price-comparison.module.css";

type State = { status: "idle" | "loading" | "failed" } | { status: "ready"; lines: EvidenceLine[] };

function Line({ line }: { line: EvidenceLine }) {
  if (line.kind === "interface") return <details><summary>采集接口（核验依据）</summary><small>此链接用于采集价格，直接访问可能返回错误；订阅请通过套餐详情的“前往官方”入口。</small><a href={line.href} target="_blank" rel="noopener noreferrer nofollow">查看原始接口 ↗</a></details>;
  if (line.kind === "link") return <p>{line.external
    ? <a href={line.href} target="_blank" rel="noopener noreferrer nofollow">{line.text}</a>
    : <Link href={line.href} prefetch={false}>{line.text}</Link>}</p>;
  return <p>{line.text}{line.time && <time dateTime={line.time.iso}>{line.time.label}</time>}</p>;
}

/**
 * One cell's "来源与核验". The table ships it closed and empty; the lines are fetched the first
 * time it is opened. `cell` is "vendor:plan:channel:region", none of which contain a colon.
 */
export function EvidenceDisclosure({ cell, exact }: { cell: string; exact: boolean }) {
  const [state, setState] = useState<State>({ status: "idle" });
  const load = () => {
    const [vendor = "", plan = "", channel = "", region = ""] = cell.split(":");
    setState({ status: "loading" });
    fetch(`/api/official-prices/evidence?${new URLSearchParams({ vendor, plan, channel, region })}`)
      .then(response => response.ok ? response.json() as Promise<{ lines: EvidenceLine[] }> : Promise.reject(new Error(String(response.status))))
      .then(body => setState({ status: "ready", lines: body.lines }))
      .catch(() => setState({ status: "failed" }));
  };
  return <details className={styles.evidence} onToggle={event => { if (event.currentTarget.open && (state.status === "idle" || state.status === "failed")) load(); }}>
    <summary>{exact ? "来源与核验" : "查看原因"}</summary>
    {state.status === "ready" ? state.lines.map((line, index) => <Line key={index} line={line} />)
      : state.status === "failed" ? <p role="status">暂时读不到核验记录。<button type="button" className={styles.retry} onClick={load}>重试</button></p>
        : state.status === "loading" ? <p role="status">正在读取核验记录…</p> : null}
  </details>;
}
