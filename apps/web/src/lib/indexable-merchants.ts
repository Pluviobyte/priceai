import { query } from "./database";

// A merchant page is worth indexing only while the current card-price publication lists at least
// one of its offers. In November 2026, 264 of 990 merchant pages in the sitemap showed "当前报价 0 条"
// (230 of them paused sources); Google left 472 merchant URLs "discovered, not indexed" while the
// product pages waited in the same crawl queue. Empty merchants stay reachable but carry noindex and
// leave the sitemap; they come back on their own once a publication lists their offers again.
// The joins mirror the merchant listing query, so a page counts as non-empty exactly when it shows offers.
const PUBLISHED_OFFER_EXISTS = `exists (
  select 1 from offers o
    join sources s on s.id=o.source_id
    join canonical_products cp on cp.id=o.canonical_product_id
    join raw_offer_snapshots ros on ros.id=o.latest_raw_snapshot_id
    join offer_matches om on om.raw_offer_snapshot_id=ros.id
   where s.merchant_id=m.id and o.availability_state <> 'quarantined'
     and o.publish_generation_id=(select pc.current_generation_id from publication_channels pc where pc.channel='card_prices' limit 1))`;

// The sitemap asks about every merchant at once. Run per merchant, the check above took four seconds
// on the December 2026 catalogue and timed out under load, which silently put every merchant back.
// One pass over the publication's offers answers in a few hundred milliseconds; it skips the
// snapshot and match joins, which every published offer has.
export async function getIndexableMerchants(read: typeof query = query): Promise<Array<{ slug: string; updated_at: Date }>> {
  return read<{ slug: string; updated_at: Date }>(`select m.slug,m.updated_at from merchants m
    where m.status='active' and m.id in (
      select s.merchant_id from offers o join sources s on s.id=o.source_id
       where o.availability_state <> 'quarantined'
         and o.publish_generation_id=(select pc.current_generation_id from publication_channels pc where pc.channel='card_prices' limit 1))`);
}

export async function merchantHasPublishedOffers(merchantId: string, read: typeof query = query): Promise<boolean> {
  const [row] = await read<{ listed: boolean }>(`select ${PUBLISHED_OFFER_EXISTS} listed from merchants m where m.id=$1`, [merchantId]);
  return row?.listed ?? false;
}
