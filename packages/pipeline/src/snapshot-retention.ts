import { sql } from 'drizzle-orm';
import type { Database } from '@price-radar/database';

export interface RetentionGeneration {
  id: string; channel: string | null; previous_generation_id: string | null;
  status: string; snapshot_state: string; snapshot_pinned: boolean;
  generated_at: Date; offer_count: number;
}
export interface RetentionPointer {
  channel: string; current_generation_id: string | null; previous_generation_id: string | null;
}
export interface RetentionPolicy {
  denseHours: number;
  checkpointDays: number;
  maxRetainedRows: number;
  /** False keeps a daily checkpoint alone, without the version before it. Default true. */
  keepCheckpointPredecessor?: boolean;
}

export function validateRetentionPolicy(policy: RetentionPolicy) {
  if (!Number.isFinite(policy.denseHours) || policy.denseHours < 1 ||
      !Number.isInteger(policy.checkpointDays) || policy.checkpointDays < 1 ||
      policy.checkpointDays * 24 < policy.denseHours ||
      !Number.isSafeInteger(policy.maxRetainedRows) || policy.maxRetainedRows < 1) {
    throw new Error('invalid_retention_policy');
  }
}

/** Metadata only. An unknown/ambiguous legacy lineage is protected, never guessed. */
export function planSnapshotRetention(generations: RetentionGeneration[], pointers: RetentionPointer[],
  policy: RetentionPolicy, now = new Date()) {
  validateRetentionPolicy(policy);
  const byId = new Map(generations.map(g => [g.id, g]));
  const channels = new Map<string, Set<string>>();
  const visit = (id: string | null, channel: string) => {
    const visited = new Set<string>();
    while (id && !visited.has(id)) {
      visited.add(id);
      const generation = byId.get(id);
      if (!generation) break;
      const owners = channels.get(id) ?? new Set<string>();
      if (owners.has(channel)) break;
      owners.add(channel); channels.set(id, owners);
      id = generation.previous_generation_id;
    }
  };
  for (const g of generations) if (g.channel) visit(g.id, g.channel);
  for (const p of pointers) { visit(p.current_generation_id, p.channel); visit(p.previous_generation_id, p.channel); }
  const keep = new Map<string, string>();
  for (const p of pointers) for (const id of [p.current_generation_id, p.previous_generation_id]) if (id) keep.set(id, 'live_pointer');
  const daily = new Set<string>();
  const ordered = [...generations].sort((a,b) => b.generated_at.getTime()-a.generated_at.getTime() || a.id.localeCompare(b.id));
  for (const g of ordered) {
    if (g.snapshot_state === 'pruned') continue;
    if (g.snapshot_pinned) keep.set(g.id, 'pinned');
    if (g.status !== 'superseded') keep.set(g.id, 'not_superseded');
    const owners = channels.get(g.id);
    if (!owners || owners.size !== 1) { keep.set(g.id, 'unknown_channel'); continue; }
    if (g.snapshot_state !== 'retained') continue; // Resume already marked pruning below.
    const age = now.getTime() - g.generated_at.getTime();
    if (age <= policy.denseHours * 3_600_000) keep.set(g.id, 'recent');
    if (age <= policy.checkpointDays * 86_400_000) {
      const key = `${[...owners][0]}:${g.generated_at.toISOString().slice(0,10)}`;
      if (!daily.has(key)) { keep.set(g.id, keep.get(g.id) ?? 'daily_checkpoint'); daily.add(key); }
    }
  }
  // One predecessor per retained version supports comparisons; do not recursively retain all history.
  for (const id of [...keep.keys()]) {
    if (policy.keepCheckpointPredecessor === false && keep.get(id) === 'daily_checkpoint') continue;
    const predecessor = byId.get(id)?.previous_generation_id;
    if (predecessor && byId.get(predecessor)?.snapshot_state === 'retained') keep.set(predecessor, keep.get(predecessor) ?? 'comparison_predecessor');
  }
  const retained = ordered.filter(g => keep.has(g.id) && g.snapshot_state !== 'pruned');
  const candidates = ordered.filter(g => !keep.has(g.id) && g.status === 'superseded' && ['retained','pruning'].includes(g.snapshot_state)).reverse();
  const estimatedRetainedRows = retained.reduce((sum,g) => sum+g.offer_count,0);
  return { retained: retained.map(g => ({id:g.id,reason:keep.get(g.id)!})),
    candidates: candidates.map(g => ({id:g.id,estimatedRows:g.offer_count,state:g.snapshot_state})),
    estimatedRetainedRows, estimatedCandidateRows: candidates.reduce((sum,g) => sum+g.offer_count,0),
    budgetExceeded: estimatedRetainedRows > policy.maxRetainedRows,
    // A capacity target never overrides a protected rollback point or a retention promise.
  };
}

interface RetentionConnection {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, any>[]; rowCount: number | null }>;
}

/** Caller supplies the host/vacuum guards. This transaction rechecks all protections per batch. */
export async function pruneSnapshotBatch(client: RetentionConnection, policy: RetentionPolicy, generationId: string) {
  try {
    await client.query('begin');
    await client.query("set local statement_timeout='3s'");
    await client.query("set local lock_timeout='200ms'");
    const lock=await client.query('select pg_try_advisory_xact_lock(718231,1) as acquired');
    if(!lock.rows[0]?.acquired) throw new Error('publication_busy_paused');
    const generations=await client.query('select id,channel,previous_generation_id,status,snapshot_state,snapshot_pinned,generated_at,offer_count from publish_generations');
    const pointers=await client.query('select channel,current_generation_id,previous_generation_id from publication_channels');
    const report=planSnapshotRetention(generations.rows as RetentionGeneration[],pointers.rows as RetentionPointer[],policy);
    if(report.budgetExceeded) throw new Error('retention_budget_requires_review');
    if(!report.candidates.some(g=>g.id===generationId)) throw new Error('generation_is_protected_or_complete');
    await client.query("update publish_generations set snapshot_state='pruning' where id=$1",[generationId]);
    const deleted=await client.query(`with batch as (
      select id from published_offer_snapshots where publish_generation_id=$1 limit 200
    ) delete from published_offer_snapshots s using batch where s.id=batch.id returning s.id`,[generationId]);
    const remaining=await client.query('select 1 from published_offer_snapshots where publish_generation_id=$1 limit 1',[generationId]);
    if(!remaining.rowCount) await client.query("update publish_generations set snapshot_state='pruned' where id=$1",[generationId]);
    await client.query(`insert into audit_logs(actor_id,action,target_type,target_id,reason,after_value)
      values('snapshot-retention','publication.snapshot_prune','publish_generation',$1,'bounded maintenance',$2::jsonb)`,
      [generationId,JSON.stringify({deleted:deleted.rowCount,complete:!remaining.rowCount,policy})]);
    await client.query('commit');
    return {deleted:deleted.rowCount,complete:!remaining.rowCount};
  } catch(error) { await client.query('rollback'); throw error; }
}

export interface AutomaticRetentionOptions {
  /** Every version younger than this is kept. */
  denseHours: number;
  /** Older than that, the last version of each UTC day is kept for this many days. */
  checkpointDays: number;
  /** Snapshot rows deleted per transaction. */
  batchRows?: number;
  /** Snapshot rows deleted per call, across versions. */
  maxRows?: number;
  now?: Date;
}

export interface AutomaticRetentionResult {
  deletedRows: number;
  prunedGenerations: number;
  /** Versions still waiting to be pruned when the call returned. */
  remainingGenerations: number;
  /** True when a publication or rollback held the lock and the call gave way. */
  busy: boolean;
}

/**
 * Deletes snapshot rows of versions the policy no longer keeps, oldest first, a bounded number
 * per call. Every batch is its own short transaction under the publication lock, so a
 * publication never waits behind more than one batch, and replans from the stored state, so a
 * version that became a pointer or was pinned in the meantime is left alone. A version stays
 * `pruning` until its last row is gone and is then marked `pruned`; an interrupted run resumes.
 */
export async function pruneExpiredSnapshots(db: Database, options: AutomaticRetentionOptions): Promise<AutomaticRetentionResult> {
  const policy: RetentionPolicy = { denseHours: options.denseHours, checkpointDays: options.checkpointDays,
    maxRetainedRows: Number.MAX_SAFE_INTEGER, keepCheckpointPredecessor: false };
  validateRetentionPolicy(policy);
  const batchRows = Math.max(1, Math.floor(options.batchRows ?? 5_000));
  const maxRows = Math.max(batchRows, Math.floor(options.maxRows ?? 10_000));
  const result: AutomaticRetentionResult = { deletedRows: 0, prunedGenerations: 0, remainingGenerations: 0, busy: false };
  while (result.deletedRows < maxRows) {
    const step = await db.transaction(async tx => {
      await tx.execute(sql`set local lock_timeout='500ms'`);
      await tx.execute(sql`set local statement_timeout='30s'`);
      const lock = await tx.execute(sql`select pg_try_advisory_xact_lock(718231, 1) as acquired`);
      if (!lock.rows[0]?.acquired) return { busy: true as const };
      const generations = await tx.execute(sql`select id::text,channel,previous_generation_id::text,status,snapshot_state,snapshot_pinned,generated_at,offer_count from publish_generations`);
      const pointers = await tx.execute(sql`select channel,current_generation_id::text,previous_generation_id::text from publication_channels`);
      const report = planSnapshotRetention(
        generations.rows.map(row => ({ ...row, generated_at: new Date(String(row.generated_at)), offer_count: Number(row.offer_count) })) as RetentionGeneration[],
        pointers.rows as unknown as RetentionPointer[], policy, options.now ?? new Date());
      const candidate = report.candidates[0];
      if (!candidate) return { busy: false as const, remaining: 0 };
      await tx.execute(sql`update publish_generations set snapshot_state='pruning' where id=${candidate.id}::uuid and snapshot_state='retained'`);
      const deleted = await tx.execute(sql`delete from published_offer_snapshots where id in (
        select id from published_offer_snapshots where publish_generation_id=${candidate.id}::uuid limit ${batchRows})`);
      const left = await tx.execute(sql`select 1 from published_offer_snapshots where publish_generation_id=${candidate.id}::uuid limit 1`);
      const complete = left.rows.length === 0;
      if (complete) {
        await tx.execute(sql`update publish_generations set snapshot_state='pruned' where id=${candidate.id}::uuid`);
        await tx.execute(sql`insert into audit_logs(actor_id,action,target_type,target_id,reason,after_value)
          values('snapshot-retention','publication.snapshot_prune','publish_generation',${candidate.id},'automatic retention',
            ${JSON.stringify({ complete: true, denseHours: policy.denseHours, checkpointDays: policy.checkpointDays })}::jsonb)`);
      }
      return { busy: false as const, deleted: deleted.rowCount ?? 0, complete, remaining: report.candidates.length - (complete ? 1 : 0) };
    });
    if (step.busy) { result.busy = true; break; }
    result.remainingGenerations = step.remaining;
    if (step.deleted === undefined) break;
    result.deletedRows += step.deleted;
    if (step.complete) result.prunedGenerations += 1;
    if (step.remaining === 0) break;
  }
  return result;
}
