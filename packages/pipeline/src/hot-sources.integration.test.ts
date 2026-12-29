import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { sql } from 'drizzle-orm';
import { createDatabase } from '@price-radar/database';
import { publishLatestSnapshots } from './publish.js';
import { seedCanonicalProducts } from './catalog-products.js';
import { prioritizeHotSources } from './hot-sources.js';
import { findChannelWork } from './scheduler.js';

const adminUrl=process.env.POLICY_TEST_DATABASE_URL;
test('sources holding the lowest published prices are refreshed first within a platform budget', {skip:!adminUrl}, async()=>{
  const admin=new pg.Client({connectionString:adminUrl});await admin.connect();
  const name=`hot_sources_test_${randomUUID().replaceAll('-','')}`;await admin.query(`create database "${name}"`);
  const url=new URL(adminUrl!);url.pathname=`/${name}`;
  const handle=createDatabase(url.toString());const db=handle.db;
  const now=new Date();
  const hoursAgo=(hours:number)=>new Date(now.getTime()-hours*3_600_000);
  async function source(entry:string,lastSuccessHoursAgo:number){
    const id=randomUUID();
    await db.execute(sql`insert into sources(id,platform_kind,platform_merchant_id,canonical_entry_url,collector_kind,enabled,health_status,last_success_at,next_run_at)
      values(${id}::uuid,'test',${id},${entry},'json_feed',true,'healthy',${hoursAgo(lastSuccessHoursAgo)},${new Date(now.getTime()+10*3_600_000)})`);
    return id;
  }
  async function snapshot(sourceId:string,title:string,price:number,stock='in_stock'){
    const run=randomUUID();
    await db.execute(sql`insert into crawl_runs(id,source_id,collector_kind,collector_version,status,complete_snapshot)
      values(${run}::uuid,${sourceId}::uuid,'json_feed','test','success',true)`);
    await db.execute(sql`insert into raw_offer_snapshots(crawl_run_id,source_id,source_item_id,raw_title,raw_price_text,raw_price_numeric,currency,stock_state_hint,stock_count,product_url,captured_at,raw_payload_hash)
      values(${run}::uuid,${sourceId}::uuid,'one',${title},${String(price)},${price},'CNY',${stock},${stock==='in_stock'?10:0},'https://example.com/one',${now},${run})`);
    await db.execute(sql`update sources set latest_complete_run_id=${run}::uuid where id=${sourceId}::uuid`);
  }
  // Measured throughput: a platform that completed `count` crawls in the last 24 hours.
  async function throughput(sourceId:string,count:number){
    await db.execute(sql`insert into crawl_runs(source_id,collector_kind,collector_version,status,complete_snapshot,finished_at)
      select ${sourceId}::uuid,'json_feed','test','success',true,now()-interval '1 hour' from generate_series(1,${count})`);
  }
  const title='ChatGPT Plus 官方正价代充 一个月 充值自己账号';
  try {
    await migrate(db,{migrationsFolder:fileURLToPath(new URL('../../database/drizzle/',import.meta.url))});
    await seedCanonicalProducts(db);
    // Four LDXP shops sell the same plan; a fifth holds only a backlog of other goods.
    const cheapest=await source('https://wzyp.cn/shop/a',3), second=await source('https://wzyp.cn/shop/b',0.5);
    const third=await source('https://wzyp.cn/shop/c',3), fourth=await source('https://wzyp.cn/shop/d',3);
    const backlog=await source('https://wzyp.cn/shop/e',20);
    const selfHosted=await source('https://shop.example-dujiao.test/',3);
    await snapshot(cheapest,title,100);await snapshot(second,title,110);await snapshot(third,title,120);await snapshot(fourth,title,130);
    await snapshot(backlog,'一块普通石头',1);await snapshot(selfHosted,'Claude Pro 官方代充 一个月 充值自己账号',105);
    await publishLatestSnapshots(db,{now,allowEmpty:true});
    const published=(await db.execute<{n:number}>(sql`select count(*)::int n from offers o join publication_channels pc
      on pc.current_generation_id=o.publish_generation_id where o.availability_state='purchasable'`)).rows[0]!.n;
    assert.ok(published>=5,`expected purchasable offers, got ${published}`);
    // 48 LDXP crawls a day = 2 an hour; half of that for 2 hours leaves room for exactly 2 hot sources.
    await throughput(backlog,48);
    // Self-hosted shops pool their budget across hosts: 24 crawls a day leaves 1 slot.
    await throughput(selfHosted,24);
    await db.execute(sql`update sources set next_run_at=now()-interval '1 hour' where id=${backlog}::uuid`);

    const first=await prioritizeHotSources(db,{topK:3,intervalMs:2*3_600_000,capacityShare:0.5});
    const priority=async()=>new Map((await db.execute<{id:string;refresh_priority:number;next_run_at:string}>(
      sql`select id,refresh_priority,next_run_at from sources`)).rows.map(row=>[row.id,{...row,next_run_at:new Date(row.next_run_at)}]));
    let rows=await priority();
    assert.equal(rows.get(cheapest)!.refresh_priority,1);
    assert.equal(rows.get(second)!.refresh_priority,1);
    assert.equal(rows.get(third)!.refresh_priority,0,'third holder is over the LDXP budget');
    assert.equal(rows.get(fourth)!.refresh_priority,0,'outside the top 3');
    assert.equal(rows.get(selfHosted)!.refresh_priority,1);
    assert.equal(first.hot,3);
    assert.deepEqual(first.platforms.find(p=>p.platform==='ldxp_shop_api'),{platform:'ldxp_shop_api',candidates:3,budget:2,hot:2});
    // Due two hours after the last success; never moved into the past beyond now.
    assert.ok(Math.abs(rows.get(cheapest)!.next_run_at.getTime()-now.getTime())<60_000);
    assert.ok(Math.abs(rows.get(second)!.next_run_at.getTime()-(hoursAgo(0.5).getTime()+2*3_600_000))<1000);
    assert.ok(rows.get(third)!.next_run_at.getTime()>now.getTime()+9*3_600_000,'normal sources keep their schedule');

    // The due hot shop goes before an older backlog shop on the same platform.
    const job=await findChannelWork(db,['host:shop.example-dujiao.test'],false);
    assert.equal(job?.id,cheapest);

    // Selling out removes the shop from the hot set on the next pass; the next holder takes its slot.
    await snapshot(cheapest,title,100,'out_of_stock');
    await publishLatestSnapshots(db,{now,allowEmpty:true});
    const second_pass=await prioritizeHotSources(db,{topK:3,intervalMs:2*3_600_000,capacityShare:0.5});
    rows=await priority();
    assert.equal(rows.get(cheapest)!.refresh_priority,0);
    assert.equal(rows.get(third)!.refresh_priority,1);
    assert.equal(second_pass.demoted,1);

    // A backed-off source keeps its retry schedule.
    await db.execute(sql`update sources set consecutive_failures=2,health_status='retrying' where id=${second}::uuid`);
    await prioritizeHotSources(db,{topK:3,intervalMs:2*3_600_000,capacityShare:0.5});
    assert.equal((await priority()).get(second)!.refresh_priority,0);

    // Scoped refreshes update last_checked_at without updating last_success_at (full sweep).
    // prioritizeHotSources must measure the 2h cadence from last_checked_at so it never resets
    // next_run_at back to now() in a tight loop.
    const checkedRecently = new Date(now.getTime() - 10 * 60_000);
    await db.execute(sql`update sources set last_success_at=${hoursAgo(8)}, last_checked_at=${checkedRecently},
      next_run_at=${new Date(now.getTime() + 10 * 3_600_000)} where id=${third}::uuid`);
    await prioritizeHotSources(db,{topK:3,intervalMs:2*3_600_000,capacityShare:0.5});
    const thirdAfter = (await priority()).get(third)!;
    assert.equal(thirdAfter.refresh_priority, 1);
    assert.ok(Math.abs(thirdAfter.next_run_at.getTime() - (checkedRecently.getTime() + 2 * 3_600_000)) < 5_000,
      'scoped hot source should wait 2h from last_checked_at, not become immediately due');
  } finally {await handle.close();await admin.query(`drop database "${name}"`);await admin.end();}
});
