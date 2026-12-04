import { createAsyncCache } from "./async-cache";
import { query } from "./database";

/** An in-stock offer whose price fell between two consecutive observations and still stands. */
export interface PublicPriceDrop {
  offerId: string;
  productSlug: string;
  productName: string;
  merchantName: string;
  offerMode: string;
  price: number;
  previousPrice: number;
  observedAt: Date;
}

interface DropRow {
  offer_id: string;
  product_slug: string;
  product_name: string;
  merchant_name: string;
  offer_mode: string;
  price: string;
  previous_price: string;
  observed_at: Date;
}

export interface PriceDropOptions {
  /** Limit the list to one product. */
  productSlug?: string;
  days: number;
  /** Smallest fall worth reporting, e.g. 0.2 for 20%. */
  minDrop: number;
  /** Lowest current price in yuan; below it a "drop" is a few cents of noise. */
  minPrice: number;
  limit: number;
}

// The whole market repriced about 3,900 times a day in December 2026, some 1,700 of them
// downwards; a feed of every one is unreadable. The site-wide feed keeps large drops on offers
// that cost real money; a single product's feed can afford to be more sensitive.
export const SITE_DROP_OPTIONS: PriceDropOptions = { days: 3, minDrop: 0.2, minPrice: 10, limit: 80 };
export const PRODUCT_DROP_OPTIONS: Omit<PriceDropOptions, "productSlug"> = { days: 7, minDrop: 0.1, minPrice: 1, limit: 60 };

// Falling to under a tenth of the old price is a listing that changed what it sells (or a typo),
// not a discount.
const LARGEST_DROP = 0.9;

export async function loadPriceDrops(options: PriceDropOptions, read: typeof query = query): Promise<PublicPriceDrop[]> {
  // Shaped like the change list in public-catalog: the rows are chosen before the names are
  // joined on, and the two status checks are arrays read once.
  const rows = await read<DropRow>(
    `with sequenced as (
       select oph.offer_id,oph.price,oph.currency,oph.stock_state,oph.stock_count,oph.observed_at,
              lag(oph.price) over (partition by oph.offer_id order by oph.observed_at) previous_price
         from offer_price_history oph
        where oph.observed_at>=now()-(($1::int + 7) * interval '1 day')
     ), drops as (
       select distinct on (offer_id) *
         from sequenced
        where observed_at>=now()-($1::int * interval '1 day')
          and previous_price>0
          and price<=previous_price*(1-$2::numeric)
          and price>=previous_price*(1-$3::numeric)
          and price>=$4::numeric
          and currency='CNY'
          and stock_state in ('in_stock','low_stock') and (stock_count is null or stock_count>0)
        order by offer_id,observed_at desc
     ), visible as (
       select d.*,o.canonical_product_id,o.source_id,o.offer_mode
         from drops d
         join offers o on o.id=d.offer_id
        where o.availability_state='purchasable' and o.price=d.price
          and o.canonical_product_id=any(array(select cp.id from canonical_products cp
                where cp.status='active' and ($5::text is null or cp.slug=$5::text)))
          and o.source_id=any(array(select s.id from sources s join merchants m on m.id=s.merchant_id where m.status='active'))
        order by d.observed_at desc,d.offer_id
        limit $6::int
     )
     select v.offer_id,cp.slug product_slug,cp.display_name product_name,m.name merchant_name,
            v.offer_mode,v.price::text price,v.previous_price::text previous_price,v.observed_at
       from visible v
       join canonical_products cp on cp.id=v.canonical_product_id
       join sources s on s.id=v.source_id
       join merchants m on m.id=s.merchant_id
      order by v.observed_at desc,v.offer_id`,
    [options.days, options.minDrop, LARGEST_DROP, options.minPrice, options.productSlug ?? null, options.limit],
  );
  return rows.map(row => ({
    offerId: row.offer_id, productSlug: row.product_slug, productName: row.product_name,
    merchantName: row.merchant_name, offerMode: row.offer_mode,
    price: Number(row.price), previousPrice: Number(row.previous_price), observedAt: new Date(row.observed_at),
  }));
}

const globalForDrops = globalThis as typeof globalThis & {
  priceRadarPriceDropCache?: ReturnType<typeof createAsyncCache<string, PublicPriceDrop[]>>;
};
// Feed readers poll on their own schedule; every poll inside five minutes shares one read.
const dropCache = globalForDrops.priceRadarPriceDropCache
  ?? createAsyncCache<string, PublicPriceDrop[]>({ ttlMs: 5 * 60_000, maxEntries: 128, maxPending: 2 });
globalForDrops.priceRadarPriceDropCache = dropCache;

export function getPriceDrops(productSlug?: string): Promise<PublicPriceDrop[]> {
  const options: PriceDropOptions = productSlug ? { ...PRODUCT_DROP_OPTIONS, productSlug } : SITE_DROP_OPTIONS;
  return dropCache.get(productSlug ?? "", () => loadPriceDrops(options));
}

export const OFFER_MODE_NAMES: Readonly<Record<string, string>> = {
  recharge: "自己账号代充", finished_account: "成品账号", redeem_code: "兑换码 / 卡密", team_seat: "团队席位",
  shared_account: "共享账号", web_mirror: "网页镜像", reverse_proxy: "反代服务", short_term: "短期体验",
  api_credit: "API 额度", unknown: "交付待确认",
};
