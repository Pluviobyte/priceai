import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import pg from 'pg';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { sql } from 'drizzle-orm';
import { createDatabase } from '@price-radar/database';
import { snapshotIdSql } from './snapshot-id.js';
import { publishLatestSnapshots } from './publish.js';
import { rollbackPublication, storePublicGenerationSnapshot } from './generations.js';
import { seedCanonicalProducts } from './catalog-products.js';
import { pruneSnapshotBatch } from './snapshot-retention.js';

const adminUrl=process.env.POLICY_TEST_DATABASE_URL;
test('publication deduplication preserves observations, history, changes and rollback safety',{skip:!adminUrl},async t=>{
  const admin=new pg.Client({connectionString:adminUrl});await admin.connect();
  const name=`price_retention_test_${randomUUID().replaceAll('-','')}`;
  await admin.query(`create database "${name}"`);
  const url=new URL(adminUrl!);url.pathname=`/${name}`;
  const handle=createDatabase(url.toString());const db=handle.db;
  const source=randomUUID(),run=randomUUID(),merchant=randomUUID();
  const at=new Date('2026-09-16T10:00:00Z');
  try{
    await migrate(db,{migrationsFolder:fileURLToPath(new URL('../../database/drizzle/',import.meta.url))});
    await seedCanonicalProducts(db);
    await db.execute(sql`insert into merchants(id,name,slug) values(${merchant}::uuid,'Test merchant','test-merchant')`);
    await db.execute(sql`insert into sources(id,merchant_id,platform_kind,platform_merchant_id,canonical_entry_url,collector_kind,enabled)
      values(${source}::uuid,${merchant}::uuid,'test','test','https://example.com/shop','json_feed',true)`);
    await db.execute(sql`insert into crawl_runs(id,source_id,collector_kind,collector_version,status,complete_snapshot)
      values(${run}::uuid,${source}::uuid,'json_feed','1','success',true)`);
    await db.execute(sql`update sources set latest_complete_run_id=${run}::uuid where id=${source}::uuid`);
    await db.execute(sql`insert into raw_offer_snapshots(crawl_run_id,source_id,source_item_id,raw_title,raw_price_text,raw_price_numeric,currency,stock_count,stock_state_hint,product_url,captured_at,raw_payload_hash)
      values(${run}::uuid,${source}::uuid,'one','ChatGPT Plus 独享账号 月付','100','100','CNY',10,'in_stock','https://example.com/item',${at},'test-payload-hash-0001')`);
    const first=await publishLatestSnapshots(db,{now:at});
    assert.equal(first.unchanged,false);assert.equal(first.offerCount,1);
    await t.test('new snapshot IDs carry publication time and UUIDv7 version without rewriting legacy IDs',async()=>{
      const row=(await db.execute(sql`select id from published_offer_snapshots where publish_generation_id=${first.generationId}::uuid`)).rows[0]!;
      const id=String(row.id);
      assert.match(id,/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      assert.equal(parseInt(id.replaceAll('-','').slice(0,12),16),at.getTime());
    });
    await t.test('UUIDv7 SQL is evaluated per row, preserves variant, and supports 48-bit timestamp boundaries',async()=>{
      for(const time of [0,at.getTime(),0xffffffffffff]) {
        const rows=(await db.execute(sql`select ${snapshotIdSql(new Date(time))} as id from generate_series(1,10000)`)).rows;
        const ids=rows.map(row=>String(row.id));
        assert.equal(new Set(ids).size,10000);
        for(const id of ids){
          assert.match(id,/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
          assert.equal(parseInt(id.replaceAll('-','').slice(0,12),16),time);
        }
      }
      assert.throws(()=>snapshotIdSql(new Date(-1)),/invalid_snapshot_id_timestamp/);
      assert.throws(()=>snapshotIdSql(new Date(NaN)),/invalid_snapshot_id_timestamp/);
      assert.throws(()=>snapshotIdSql(new Date(0x1000000000000)),/invalid_snapshot_id_timestamp/);
    });
    const later=new Date(at.getTime()+60000);
    await db.execute(sql`update raw_offer_snapshots set captured_at=${later}`);
    await t.test('same business content refreshes live clocks without adding history',async()=>{
      const before=(await db.execute(sql`select m.xmin::text as match_revision,a.xmin::text as attribute_revision from offer_matches m join offer_attributes a on a.offer_match_id=m.id`)).rows;
      const second=await publishLatestSnapshots(db,{now:later});
      assert.equal(second.unchanged,true);assert.equal(second.generationId,first.generationId);
      const after=(await db.execute(sql`select m.xmin::text as match_revision,a.xmin::text as attribute_revision from offer_matches m join offer_attributes a on a.offer_match_id=m.id`)).rows;
      assert.deepEqual(after,before,'unchanged classification must not rewrite match/attribute rows');
      const rows=await db.execute(sql`select (select count(*)::int from publish_generations) as generations,
        (select count(*)::int from published_offer_snapshots) as snapshots,
        (select offer_verified_at from offers limit 1) as live_time,
        (select offer_verified_at from published_offer_snapshots limit 1) as historical_time`);
      assert.equal(rows.rows[0]?.generations,1);assert.equal(rows.rows[0]?.snapshots,1);
      assert.equal(new Date(String(rows.rows[0]?.live_time)).getTime(),later.getTime());
      assert.equal(new Date(String(rows.rows[0]?.historical_time)).getTime(),at.getTime());
    });
    await t.test('manual attribute changes update existing rows and absent attributes are repaired',async()=>{
      await db.execute(sql`insert into classification_overrides(source_id,source_item_id,decision,attribute_overrides,reason,created_by)
        values(${source}::uuid,'one','approve','{"durationDays":90}'::jsonb,'test','test')`);
      await publishLatestSnapshots(db,{now:later});
      const changed=(await db.execute(sql`select m.review_status,a.duration_days from offer_matches m join offer_attributes a on a.offer_match_id=m.id`)).rows[0]!;
      assert.equal(changed.review_status,'manual_approved');assert.equal(changed.duration_days,90);
      await db.execute(sql`delete from offer_attributes`);
      await publishLatestSnapshots(db,{now:later});
      assert.equal((await db.execute(sql`select duration_days from offer_attributes`)).rows[0]!.duration_days,90);
      await db.execute(sql`update classification_overrides set active=false`);
      await publishLatestSnapshots(db,{now:later});
      const restored=(await db.execute(sql`select m.review_status,a.duration_days from offer_matches m join offer_attributes a on a.offer_match_id=m.id`)).rows[0]!;
      assert.equal(restored.review_status,'auto_approved');assert.notEqual(restored.duration_days,90);
    });
    await t.test('freshness transition alone publishes a version',async()=>{
      const changed=await publishLatestSnapshots(db,{now:new Date(later.getTime()+7*3600000)});
      assert.equal(changed.unchanged,false);assert.notEqual(changed.generationId,first.generationId);
    });
    await t.test('price change publishes and persists comparison without modifying old snapshots',async()=>{
      await db.execute(sql`update raw_offer_snapshots set raw_price_numeric='110',raw_price_text='110'`);
      const changed=await publishLatestSnapshots(db,{now:new Date(later.getTime()+7*3600000+15*60000)});
      const row=(await db.execute(sql`select added_count,removed_count,changed_count,content_hash,manifest_hash from publish_generations where id=${changed.generationId}::uuid`)).rows[0]!;
      assert.equal(row.changed_count,1);assert.equal(row.added_count,0);assert.equal(row.removed_count,0);
      assert.ok(row.content_hash);assert.equal(row.manifest_hash,null);
      const old=(await db.execute(sql`select price from published_offer_snapshots where publish_generation_id=${first.generationId}::uuid`)).rows[0]!;
      assert.equal(Number(old.price),100);
    });
    await t.test('retained rollback succeeds and dedup compares against the restored version',async()=>{
      const result=await rollbackPublication(db,{targetGenerationId:first.generationId,actorId:'test',reason:'integration test'});
      assert.equal(result.restoredOffers,1);
      const next=await publishLatestSnapshots(db,{now:new Date(later.getTime()+8*3600000)});assert.equal(next.unchanged,false);
    });
    await t.test('object manifest hash stays distinct from content hash and is not overwritten on reuse',async()=>{
      let writes=0;
      const store={putJson:async(key:string,value:unknown)=>{
        writes++;const body=JSON.stringify(value);
        return {uri:`s3://test/${key}`,sha256:createHash('sha256').update(body).digest('hex'),size:body.length};
      }};
      const stored=await storePublicGenerationSnapshot(db,store,first.generationId);
      const reused=await storePublicGenerationSnapshot(db,store,first.generationId);
      assert.equal(writes,1);assert.equal(stored.sha256,reused.sha256);
      const record=(await db.execute(sql`select content_hash,manifest_hash from publish_generations where id=${first.generationId}::uuid`)).rows[0]!;
      assert.equal(record.manifest_hash,stored.sha256);assert.notEqual(record.content_hash,record.manifest_hash);
    });
    await t.test('pruning state blocks rollback even while snapshot rows remain',async()=>{
      await db.execute(sql`update publish_generations set snapshot_state='pruning' where id=${first.generationId}::uuid`);
      await assert.rejects(rollbackPublication(db,{targetGenerationId:first.generationId,actorId:'test',reason:'must reject'}),/generation_snapshot_expired/);
    });
    await t.test('publication does not queue behind retention or rollback lock',async()=>{
      const blocker=new pg.Client({connectionString:url.toString()});await blocker.connect();
      try{await blocker.query('begin');await blocker.query('select pg_advisory_xact_lock(718231,1)');
        await assert.rejects(publishLatestSnapshots(db,{now:later}),/publication_busy/);
      }finally{await blocker.query('rollback');await blocker.end();}
    });
    await t.test('bounded deletion resumes, audits, rejects protected versions and cannot race publication',async()=>{
      const connection=new pg.Client({connectionString:url.toString()});await connection.connect();
      const old=randomUUID();const policy={denseHours:24,checkpointDays:7,maxRetainedRows:100000};
      try{
        await connection.query(`insert into publish_generations(id,status,channel,generated_at,offer_count)
          values($1,'superseded','card_prices',now()-interval '30 days',450)`,[old]);
        // Clone a real snapshot into this disposable test database only.
        await connection.query(`insert into published_offer_snapshots
          select (jsonb_populate_record(null::published_offer_snapshots,to_jsonb(s)||jsonb_build_object(
            'id',gen_random_uuid(),'publish_generation_id',$1::text,'source_item_id','old-'||n))).*
          from published_offer_snapshots s cross join generate_series(1,450) n
          where s.publish_generation_id=$2`,[old,first.generationId]);
        const rowLocker=new pg.Client({connectionString:url.toString()});await rowLocker.connect();
        try{
          await rowLocker.query('begin');await rowLocker.query('select id from publish_generations where id=$1 for update',[old]);
          await assert.rejects(pruneSnapshotBatch(connection,policy,old),(error:unknown)=>(error as {code:string}).code==='55P03');
        }finally{await rowLocker.query('rollback');await rowLocker.end();}
        assert.equal((await connection.query('select snapshot_state from publish_generations where id=$1',[old])).rows[0].snapshot_state,'retained');
        assert.deepEqual(await pruneSnapshotBatch(connection,policy,old),{deleted:200,complete:false});
        assert.equal((await connection.query('select snapshot_state from publish_generations where id=$1',[old])).rows[0].snapshot_state,'pruning');
        await assert.rejects(rollbackPublication(db,{targetGenerationId:old,actorId:'test',reason:'partial must reject'}),/generation_snapshot_expired/);
        await connection.query('update publish_generations set snapshot_pinned=true where id=$1',[old]);
        await assert.rejects(pruneSnapshotBatch(connection,policy,old),/protected_or_complete/);
        await connection.query('update publish_generations set snapshot_pinned=false where id=$1',[old]);
        assert.deepEqual(await pruneSnapshotBatch(connection,policy,old),{deleted:200,complete:false});
        assert.deepEqual(await pruneSnapshotBatch(connection,policy,old),{deleted:50,complete:true});
        assert.equal((await connection.query('select snapshot_state from publish_generations where id=$1',[old])).rows[0].snapshot_state,'pruned');
        assert.equal((await connection.query("select count(*)::int n from audit_logs where action='publication.snapshot_prune' and target_id=$1",[old])).rows[0].n,3);
        await assert.rejects(pruneSnapshotBatch(connection,policy,old),/protected_or_complete/);
        const current=(await connection.query('select current_generation_id from publication_channels')).rows[0].current_generation_id;
        await assert.rejects(pruneSnapshotBatch(connection,policy,current),/protected_or_complete/);
        const blocker=new pg.Client({connectionString:url.toString()});await blocker.connect();
        try{await blocker.query('begin');await blocker.query('select pg_advisory_xact_lock(718231,1)');
          await assert.rejects(pruneSnapshotBatch(connection,policy,old),/publication_busy_paused/);
        }finally{await blocker.query('rollback');await blocker.end();}
      }finally{await connection.end();}
    });
    await t.test('maintenance CLI defaults to metadata-only preview',async()=>{
      const directory=await mkdtemp(join(tmpdir(),'price-retention-policy-'));
      try{
        const policyFile=join(directory,'policy.json');
        await writeFile(policyFile,JSON.stringify({denseHours:24,checkpointDays:7,maxRetainedRows:100000}));
        const before=await db.execute(sql`select count(*)::int n from published_offer_snapshots`);
        const {stdout}=await promisify(execFile)(process.execPath,['--import','tsx',fileURLToPath(new URL('../../../scripts/snapshot-retention.mts',import.meta.url)),'--policy',policyFile],
          {env:{...process.env,MAINTENANCE_DATABASE_URL:url.toString()}});
        const report=JSON.parse(stdout);assert.equal(report.mode,'preview');assert.ok(report.storage.heap_bytes);
        assert.deepEqual((await db.execute(sql`select count(*)::int n from published_offer_snapshots`)).rows,before.rows);
      }finally{await rm(directory,{recursive:true,force:true});}
    });
  }finally{await handle.close();await admin.query(`drop database "${name}"`);await admin.end();}
});


test('15-minute full snapshots preserve live prices, membership, history and restart/rollback limits',{skip:!adminUrl},async()=>{
  const admin=new pg.Client({connectionString:adminUrl});await admin.connect();
  const name=`price_retention_test_${randomUUID().replaceAll('-','')}`;
  await admin.query(`create database "${name}"`);
  const url=new URL(adminUrl!);url.pathname=`/${name}`;
  const handle=createDatabase(url.toString());const db=handle.db;
  const source=randomUUID(),run=randomUUID(),merchant=randomUUID();
  const at=new Date('2026-09-16T10:00:00Z');
  try{
    await migrate(db,{migrationsFolder:fileURLToPath(new URL('../../database/drizzle/',import.meta.url))});
    await seedCanonicalProducts(db);
    await db.execute(sql`insert into merchants(id,name,slug) values(${merchant}::uuid,'Test merchant','test-merchant')`);
    await db.execute(sql`insert into sources(id,merchant_id,platform_kind,platform_merchant_id,canonical_entry_url,collector_kind,enabled)
      values(${source}::uuid,${merchant}::uuid,'test','test','https://example.com/shop','json_feed',true)`);
    await db.execute(sql`insert into crawl_runs(id,source_id,collector_kind,collector_version,status,complete_snapshot)
      values(${run}::uuid,${source}::uuid,'json_feed','1','success',true)`);
    await db.execute(sql`update sources set latest_complete_run_id=${run}::uuid where id=${source}::uuid`);
    await db.execute(sql`insert into raw_offer_snapshots(crawl_run_id,source_id,source_item_id,raw_title,raw_price_text,raw_price_numeric,currency,stock_count,stock_state_hint,product_url,captured_at,raw_payload_hash)
      values(${run}::uuid,${source}::uuid,'one','ChatGPT Plus 独享账号 月付','100','100','CNY',10,'in_stock','https://example.com/item',${at},'test-payload-hash-0001')`);

    const first=await publishLatestSnapshots(db,{now:at});
    const snapshotBefore=(await db.execute(sql`select * from published_offer_snapshots`)).rows;
    await db.execute(sql`update raw_offer_snapshots set raw_price_numeric='120',raw_price_text='120',stock_count=4`);
    const minute=(n:number)=>new Date(at.getTime()+n*60000);
    const deferred=await publishLatestSnapshots(db,{now:minute(1),forceGeneration:true});
    assert.equal(deferred.unchanged,true);assert.equal(deferred.generationId,first.generationId);
    assert.equal(deferred.snapshotDeferredUntil,minute(15).toISOString());
    const live=(await db.execute(sql`select price,stock_count from offers where publish_generation_id=${first.generationId}::uuid`)).rows[0]!;
    assert.equal(Number(live.price),120);assert.equal(live.stock_count,4);
    assert.equal((await db.execute(sql`select count(*)::int n from offer_price_history`)).rows[0]!.n,2);
    assert.deepEqual((await db.execute(sql`select * from published_offer_snapshots`)).rows,snapshotBefore);
    // A fresh process/connection uses persisted state, not a worker-local timer.
    const restarted=createDatabase(url.toString());
    try { assert.equal((await publishLatestSnapshots(restarted.db,{now:minute(14)})).unchanged,true); }
    finally { await restarted.close(); }
    const second=await publishLatestSnapshots(db,{now:minute(15)});
    assert.equal(second.unchanged,false);assert.notEqual(second.generationId,first.generationId);
    assert.equal(Number((await db.execute(sql`select price from published_offer_snapshots where publish_generation_id=${second.generationId}::uuid`)).rows[0]!.price),120);
    await db.execute(sql`update sources set enabled=false where id=${source}::uuid`);
    const removed=await publishLatestSnapshots(db,{now:minute(16),allowEmpty:true});
    assert.equal(removed.offerCount,0);assert.equal(removed.unchanged,true);
    assert.equal((await db.execute(sql`select count(*)::int n from offers where publish_generation_id=${second.generationId}::uuid`)).rows[0]!.n,0);
    assert.equal((await db.execute(sql`select count(*)::int n from published_offer_snapshots`)).rows[0]!.n,2);
    await db.execute(sql`update sources set enabled=true where id=${source}::uuid`);
    await rollbackPublication(db,{targetGenerationId:first.generationId,actorId:'test',reason:'rollback throttle'});
    const afterRollback=await publishLatestSnapshots(db,{now:minute(17)});
    assert.equal(afterRollback.unchanged,true);assert.equal(afterRollback.snapshotDeferredUntil,minute(30).toISOString());
    assert.equal(Number((await db.execute(sql`select price from offers where publish_generation_id=${first.generationId}::uuid`)).rows[0]!.price),120);
    assert.equal((await publishLatestSnapshots(db,{now:minute(30)})).unchanged,false);
    assert.deepEqual((await db.execute(sql`select * from published_offer_snapshots where publish_generation_id=${first.generationId}::uuid`)).rows,snapshotBefore);
  }finally{await handle.close();await admin.query(`drop database "${name}"`);await admin.end();}
});

test('a catalogue larger than one read chunk publishes every item once and keeps a stable fingerprint',{skip:!adminUrl},async()=>{
  const admin=new pg.Client({connectionString:adminUrl});await admin.connect();
  const name=`price_retention_test_${randomUUID().replaceAll('-','')}`;
  await admin.query(`create database "${name}"`);
  const url=new URL(adminUrl!);url.pathname=`/${name}`;
  const handle=createDatabase(url.toString());const db=handle.db;
  const merchant=randomUUID();
  const at=new Date('2026-09-16T10:00:00Z');
  const minute=(n:number)=>new Date(at.getTime()+n*60000);
  const count=async(table:string)=>Number((await db.execute(sql.raw(`select count(*)::int n from ${table}`))).rows[0]!.n);
  try{
    await migrate(db,{migrationsFolder:fileURLToPath(new URL('../../database/drizzle/',import.meta.url))});
    await seedCanonicalProducts(db);
    await db.execute(sql`insert into merchants(id,name,slug) values(${merchant}::uuid,'Test merchant','test-merchant')`);
    // Two sources and 4,100 items: three read chunks, with one source split across a boundary.
    for(const [index,items] of [2500,1600].entries()){
      const source=randomUUID(),run=randomUUID();
      await db.execute(sql`insert into sources(id,merchant_id,platform_kind,platform_merchant_id,canonical_entry_url,collector_kind,enabled)
        values(${source}::uuid,${merchant}::uuid,'test',${`shop-${index}`},${`https://example.com/shop-${index}`},'json_feed',true)`);
      await db.execute(sql`insert into crawl_runs(id,source_id,collector_kind,collector_version,status,complete_snapshot)
        values(${run}::uuid,${source}::uuid,'json_feed','1','success',true)`);
      await db.execute(sql`update sources set latest_complete_run_id=${run}::uuid where id=${source}::uuid`);
      await db.execute(sql`insert into raw_offer_snapshots(crawl_run_id,source_id,source_item_id,raw_title,raw_description,raw_price_text,raw_price_numeric,currency,stock_count,stock_state_hint,product_url,captured_at,raw_payload_hash)
        select ${run}::uuid,${source}::uuid,'item-'||n,'ChatGPT Plus 独享账号 月付',repeat('说明',200),(100+n)::text,(100+n)::numeric,'CNY',10,'in_stock',
          'https://example.com/item/'||n,${at},'test-payload-hash-'||n from generate_series(1,${items}::int) n`);
    }
    const first=await publishLatestSnapshots(db,{now:at});
    assert.equal(first.unchanged,false);assert.equal(first.offerCount,4100);assert.equal(first.sourceCount,2);
    assert.equal(await count('offers'),4100);assert.equal(await count('offer_matches'),4100);
    assert.equal(await count('offer_price_history'),4100);
    assert.equal(await count('published_offer_snapshots'),4100);
    assert.equal(Number((await db.execute(sql`select count(*)::int n from offers where publish_generation_id=${first.generationId}::uuid`)).rows[0]!.n),4100);

    // Same content: chunked reads must reproduce the fingerprint and reuse matches and history.
    const same=await publishLatestSnapshots(db,{now:minute(15)});
    assert.equal(same.unchanged,true);assert.equal(same.generationId,first.generationId);assert.equal(same.offerCount,4100);
    assert.equal(same.snapshotDeferredUntil,undefined);
    assert.equal(await count('offer_matches'),4100);assert.equal(await count('offer_price_history'),4100);

    // One changed item anywhere in the catalogue publishes a new version with one history row.
    await db.execute(sql`update raw_offer_snapshots set raw_price_numeric='9',raw_price_text='9'
      where id=(select id from raw_offer_snapshots where source_item_id='item-1600' order by id desc limit 1)`);
    const changed=await publishLatestSnapshots(db,{now:minute(30)});
    assert.equal(changed.unchanged,false);assert.equal(changed.offerCount,4100);
    assert.equal(await count('offer_price_history'),4101);assert.equal(await count('offers'),4100);
    const generation=(await db.execute(sql`select added_count,removed_count,changed_count from publish_generations where id=${changed.generationId}::uuid`)).rows[0]!;
    assert.deepEqual({added:generation.added_count,removed:generation.removed_count,changed:generation.changed_count},{added:0,removed:0,changed:1});
  }finally{await handle.close();await admin.query(`drop database "${name}"`);await admin.end();}
});
