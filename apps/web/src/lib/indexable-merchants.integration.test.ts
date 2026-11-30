import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { createDatabase } from "@price-radar/database";

const adminUrl = process.env.POLICY_TEST_DATABASE_URL;

test("only merchants with an offer in the current publication are indexable", { skip: !adminUrl }, async () => {
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  const name = `indexable_merchants_test_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`create database "${name}"`);
  const url = new URL(adminUrl!);
  url.pathname = `/${name}`;
  const prior = process.env.DATABASE_URL;
  process.env.DATABASE_URL = url.toString();
  const handle = createDatabase(url.toString());
  // Imported once DATABASE_URL is set; a failure here must still release the admin connection.
  let close = async () => {};
  try {
    const { databasePool: pool } = await import("./database");
    close = () => pool.end();
    const { getIndexableMerchants, merchantHasPublishedOffers } = await import("./indexable-merchants");
    const insert = async (sql: string, values: unknown[]) => (await pool.query<{ id: string }>(`${sql} returning id`, values)).rows[0]!.id;
    await migrate(handle.db, { migrationsFolder: fileURLToPath(new URL("../../../../packages/database/drizzle/", import.meta.url)) });
    const [current, old] = [randomUUID(), randomUUID()];
    await pool.query("insert into publish_generations(id,status,offer_count) values($1,'published',0),($2,'published',0)", [current, old]);
    await pool.query("insert into publication_channels(channel,current_generation_id) values('card_prices',$1) on conflict(channel) do update set current_generation_id=excluded.current_generation_id", [current]);
    const product = await insert("insert into canonical_products(brand,slug,display_name,plan_family) values($1,$2,$3,$4)", ["Test", `test-${randomUUID()}`, "Test", "test"]);

    const merchant = async (slug: string, offer?: { generation: string; state: string }) => {
      const id = await insert("insert into merchants(name,slug) values($1,$1)", [slug]);
      const source = await insert("insert into sources(merchant_id,platform_kind,platform_merchant_id,canonical_entry_url,collector_kind) values($1,'test',$2,'https://example.com','test')", [id, slug]);
      if (!offer) return id;
      const run = await insert("insert into crawl_runs(source_id,collector_kind,collector_version) values($1,'test','1')", [source]);
      const raw = await insert("insert into raw_offer_snapshots(source_id,crawl_run_id,source_item_id,raw_title,raw_price_text,currency,product_url,raw_payload_hash,captured_at) values($1,$2,'one','Thing','1','CNY','https://example.com','hash',now())", [source, run]);
      await insert("insert into offer_matches(raw_offer_snapshot_id,confidence,classifier_version) values($1,0.9,'test')", [raw]);
      await insert(`insert into offers(source_id,source_item_id,canonical_product_id,latest_raw_snapshot_id,price,currency,stock_state,
        availability_state,freshness_state,offer_mode,product_url,classification_confidence,publish_generation_id)
        values($1,'one',$2,$3,1,'CNY','in_stock',$4,'fresh','unknown','https://example.com',0.9,$5)`, [source, product, raw, offer.state, offer.generation]);
      return id;
    };
    const ids = {
      listed: await merchant("listed", { generation: current, state: "purchasable" }),
      quarantined: await merchant("quarantined", { generation: current, state: "quarantined" }),
      outdated: await merchant("outdated", { generation: old, state: "purchasable" }),
      empty: await merchant("empty"),
    };

    assert.deepEqual((await getIndexableMerchants()).map((row) => row.slug), ["listed"]);
    assert.equal(await merchantHasPublishedOffers(ids.listed), true);
    for (const id of [ids.quarantined, ids.outdated, ids.empty]) assert.equal(await merchantHasPublishedOffers(id), false);
  } finally {
    await close();
    await handle.close();
    await admin.query(`drop database "${name}"`);
    await admin.end();
    if (prior === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = prior;
  }
});
