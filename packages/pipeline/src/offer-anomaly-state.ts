import { isDeepStrictEqual } from 'node:util';
import { and, eq, sql } from 'drizzle-orm';
import { offerAnomalies, type Database } from '@price-radar/database';
import type { OfferAnomaly } from '@price-radar/anomaly-detector';

type AnomalyRow = typeof offerAnomalies.$inferSelect;
type Stored = { anomaly: AnomalyRow; ignored: boolean };
export type AnomalyState = Map<string, Map<string, Stored>>;
const itemKey = (sourceId: string, itemId: string) => JSON.stringify([sourceId, itemId]);

/** One representative per stable item/kind. Legacy duplicate cleanup is a separate job.
 * Prefer the current raw row to avoid the existing snapshot/kind unique constraint.
 * The publisher's advisory lock serializes this with other publishers. */
export async function loadAnomalyState(db: Pick<Database, 'execute'>,
  items: readonly { sourceId: string; sourceItemId: string; rawId: string }[]): Promise<AnomalyState> {
  if (!items.length) return new Map();
  const identities = JSON.stringify(items.map(item => ({ source_id: item.sourceId, source_item_id: item.sourceItemId, raw_id: item.rawId })));
  // Each anomaly's raw row is looked up once, before it meets the wanted items. Joining the
  // wanted items first paired every anomaly of a shop with every wanted item of that shop and
  // looked the raw row up for each pair: tens of millions of index probes per publication.
  const result = await db.execute(sql`
    with wanted as materialized (
      select * from jsonb_to_recordset(${identities}::jsonb) as item(source_id uuid,source_item_id text,raw_id uuid)
    ), known as materialized (
      select a.*,r.source_item_id
      from offer_anomalies a join raw_offer_snapshots r on r.id=a.raw_offer_snapshot_id
      where a.source_id in (select source_id from wanted)
    )
    select distinct on (known.source_id,known.source_item_id,known.kind) known.*,
      bool_or(known.status='ignored') over(partition by known.source_id,known.source_item_id,known.kind) as ignored
    from known join wanted on wanted.source_id=known.source_id and wanted.source_item_id=known.source_item_id
    order by known.source_id,known.source_item_id,known.kind,
      (known.raw_offer_snapshot_id=wanted.raw_id) desc,
      known.detected_at desc,known.id desc
  `);
  const state: AnomalyState = new Map();
  for (const row of result.rows) {
    const key = itemKey(String(row.source_id), String(row.source_item_id));
    const group = state.get(key) ?? new Map<string, Stored>();
    group.set(String(row.kind), { ignored: row.ignored === true, anomaly: {
      id: String(row.id), sourceId: String(row.source_id), rawOfferSnapshotId: String(row.raw_offer_snapshot_id),
      offerId: row.offer_id ? String(row.offer_id) : null, kind: String(row.kind), severity: String(row.severity),
      observedValue: row.observed_value, baselineValue: row.baseline_value, details: row.details as Record<string, unknown>,
      status: String(row.status), detectedAt: new Date(String(row.detected_at)),
      resolvedAt: row.resolved_at ? new Date(String(row.resolved_at)) : null,
    }});
    state.set(key, group);
  }
  return state;
}

export async function reconcileOfferAnomalies(db: Pick<Database, 'insert' | 'update'>, state: AnomalyState,
  item: { sourceId: string; sourceItemId: string; rawId: string; offerId?: string }, detected: OfferAnomaly[], now: Date) {
  const group = state.get(itemKey(item.sourceId, item.sourceItemId)) ?? new Map<string, Stored>();
  const kinds = new Set(detected.map(anomaly => anomaly.kind));
  for (const [kind, previous] of group) {
    if (!kinds.has(kind) && previous.anomaly.status === 'open') {
      // Never overwrite an administrator's concurrent ignore decision.
      await db.update(offerAnomalies).set({ status: 'resolved', resolvedAt: now,
        details: { ...previous.anomaly.details, resolutionReason: 'condition_cleared' } })
        .where(and(eq(offerAnomalies.id, previous.anomaly.id), eq(offerAnomalies.status, 'open')));
    }
  }
  for (const anomaly of detected) {
    const previous = group.get(anomaly.kind);
    const values = { rawOfferSnapshotId: item.rawId, sourceId: item.sourceId,
      offerId: item.offerId ?? previous?.anomaly.offerId ?? null,
      kind: anomaly.kind, severity: anomaly.severity, observedValue: anomaly.observedValue ?? null,
      baselineValue: anomaly.baselineValue ?? null, details: anomaly.details };
    if (!previous) {
      await db.insert(offerAnomalies).values({ ...values, status: 'open', detectedAt: now });
      continue;
    }
    const stored = previous.anomaly;
    if (stored.status !== 'resolved' && Object.entries(values).every(([key, value]) =>
      isDeepStrictEqual(stored[key as keyof AnomalyRow], value)) && (!previous.ignored || stored.status === 'ignored')) continue;
    await db.update(offerAnomalies).set({ ...values,
      status: sql`case when ${offerAnomalies.status}='ignored' or ${previous.ignored} then 'ignored' else 'open' end`,
      detectedAt: sql`case when ${offerAnomalies.status}='resolved' then ${now} else ${offerAnomalies.detectedAt} end`,
      resolvedAt: sql`case when ${offerAnomalies.status}='ignored' then ${offerAnomalies.resolvedAt} when ${previous.ignored} then ${now} else null end`,
    }).where(eq(offerAnomalies.id, stored.id));
  }
}
