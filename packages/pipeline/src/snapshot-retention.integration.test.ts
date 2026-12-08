import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { sql } from 'drizzle-orm';
import { createDatabase } from '@price-radar/database';
import { pruneExpiredSnapshots } from './snapshot-retention.js';

const adminUrl=process.env.POLICY_TEST_DATABASE_URL;
test('automatic retention deletes only expired versions, in bounded resumable batches, without holding up publication',{skip:!adminUrl},async()=>{
  const admin=new pg.Client({connectionString:adminUrl});await admin.connect();
  const name=`retention_test_${randomUUID().replaceAll('-','')}`;await admin.query(`create database "${name}"`);
  const url=new URL(adminUrl!);url.pathname=`/${name}`;
  const handle=createDatabase(url.toString());const db=handle.db;
  const hour=3_600_000,now=new Date();
  const day=Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate())-5*24*hour;
  // Oldest first. `morning` and `noon` share a UTC day older than 48 hours: only `noon`, the later one, is that day's checkpoint.
  const versions=[
    {key:'earlier',at:new Date(day-14*hour),status:'superseded'},
    {key:'morning',at:new Date(day+10*hour),status:'superseded'},
    {key:'noon',at:new Date(day+12*hour),status:'superseded'},
    {key:'recent',at:new Date(now.getTime()-30*hour),status:'superseded'},
    {key:'previous',at:new Date(now.getTime()-hour),status:'superseded'},
    {key:'live',at:now,status:'published'},
  ].map(version=>({...version,id:randomUUID()}));
  const id=(key:string)=>versions.find(version=>version.key===key)!.id;
  const rows=async(key:string)=>Number((await db.execute(sql`select count(*)::int n from published_offer_snapshots where publish_generation_id=${id(key)}::uuid`)).rows[0]!.n);
  const state=async(key:string)=>String((await db.execute(sql`select snapshot_state from publish_generations where id=${id(key)}::uuid`)).rows[0]!.snapshot_state);
  const policy={denseHours:48,checkpointDays:3650};
  try {
    await migrate(db,{migrationsFolder:fileURLToPath(new URL('../../database/drizzle/',import.meta.url))});
    let previous:string|null=null;
    for(const version of versions){
      await db.execute(sql`insert into publish_generations(id,status,channel,generated_at,offer_count,previous_generation_id)
        values(${version.id}::uuid,${version.status},'card_prices',${version.at},12,${previous}::uuid)`);
      previous=version.id;
    }
    await db.execute(sql`insert into publication_channels(channel,current_generation_id,previous_generation_id)
      values('card_prices',${id('live')}::uuid,${id('previous')}::uuid)
      on conflict(channel) do update set current_generation_id=excluded.current_generation_id,previous_generation_id=excluded.previous_generation_id`);
    // Synthetic snapshot rows: the referenced sources, products and raw rows do not exist in this disposable database.
    const seed=new pg.Client({connectionString:url.toString()});await seed.connect();
    try{
      await seed.query("set session_replication_role=replica");
      for(const version of versions) await seed.query(`insert into published_offer_snapshots
        (publish_generation_id,source_id,source_item_id,canonical_product_id,latest_raw_snapshot_id,price,currency,stock_state,
         availability_state,freshness_state,offer_mode,product_url,first_seen_at,last_seen_at,classification_confidence)
        select $1::uuid,gen_random_uuid(),'item-'||n,gen_random_uuid(),gen_random_uuid(),10,'CNY','in_stock',
          'purchasable','fresh','recharge','https://example.com/'||n,now(),now(),1 from generate_series(1,12) n`,[version.id]);
    }finally{await seed.end();}

    // A publication in progress holds the lock: nothing is marked and nothing is deleted.
    const blocker=new pg.Client({connectionString:url.toString()});await blocker.connect();
    try{
      await blocker.query('begin');await blocker.query('select pg_advisory_xact_lock(718231,1)');
      assert.deepEqual(await pruneExpiredSnapshots(db,{...policy,now}),{deletedRows:0,prunedGenerations:0,remainingGenerations:0,busy:true});
      assert.equal(await rows('morning'),12);assert.equal(await state('morning'),'retained');
    }finally{await blocker.query('rollback');await blocker.end();}

    // With the lock free the first call only marks the expired version; no row is gone yet.
    assert.deepEqual(await pruneExpiredSnapshots(db,{...policy,now,batchRows:5,maxRows:5}),{deletedRows:0,prunedGenerations:0,remainingGenerations:1,busy:false});
    assert.equal(await rows('morning'),12);assert.equal(await state('morning'),'pruning');

    // Deleting a marked version does not need the lock: it proceeds while a publication runs,
    // in a bounded batch that leaves the version half deleted. Only the top-up reports busy.
    const publisher=new pg.Client({connectionString:url.toString()});await publisher.connect();
    try{
      await publisher.query('begin');await publisher.query('select pg_advisory_xact_lock(718231,1)');
      assert.deepEqual(await pruneExpiredSnapshots(db,{...policy,now,batchRows:5,maxRows:5}),{deletedRows:5,prunedGenerations:0,remainingGenerations:1,busy:true});
    }finally{await publisher.query('rollback');await publisher.end();}
    assert.equal(await rows('morning'),7);assert.equal(await state('morning'),'pruning');

    // The next run resumes the same version and finishes it.
    assert.deepEqual(await pruneExpiredSnapshots(db,{...policy,now,batchRows:5,maxRows:100}),{deletedRows:7,prunedGenerations:1,remainingGenerations:0,busy:false});
    assert.equal(await rows('morning'),0);assert.equal(await state('morning'),'pruned');
    assert.equal(Number((await db.execute(sql`select count(*)::int n from audit_logs where action='publication.snapshot_prune' and target_id=${id('morning')}`)).rows[0]!.n),1);

    // A marked version that is pinned afterwards, or that a pointer refers to, is left alone.
    await db.execute(sql`update publish_generations set snapshot_state='pruning',snapshot_pinned=true where id=${id('earlier')}::uuid`);
    await db.execute(sql`update publish_generations set snapshot_state='pruning' where id=${id('previous')}::uuid`);
    assert.deepEqual(await pruneExpiredSnapshots(db,{...policy,now}),{deletedRows:0,prunedGenerations:0,remainingGenerations:0,busy:false});
    assert.equal(await rows('earlier'),12);assert.equal(await rows('previous'),12);
    await db.execute(sql`update publish_generations set snapshot_state='retained',snapshot_pinned=false where id in (${id('earlier')}::uuid,${id('previous')}::uuid)`);

    // Everything the policy keeps is untouched: each day's last version, the last 48 hours and both pointers.
    for(const key of ['earlier','noon','recent','previous','live']){assert.equal(await rows(key),12,key);assert.equal(await state(key),'retained',key);}

    // Nothing is left to do.
    assert.deepEqual(await pruneExpiredSnapshots(db,{...policy,now}),{deletedRows:0,prunedGenerations:0,remainingGenerations:0,busy:false});
  } finally {
    await handle.close();
    await admin.query(`drop database if exists "${name}" with (force)`);await admin.end();
  }
});
