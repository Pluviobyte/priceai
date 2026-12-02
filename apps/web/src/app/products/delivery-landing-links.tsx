import Link from "next/link";
import { DELIVERY_KINDS, isIndexableLanding, landingHeading, landingPath, landingProduct } from "@/lib/delivery-landing";
import { getDeliveryLandingStats, landingStatsKey } from "@/lib/delivery-landing-data";

/** On a product page: the way into its per-delivery pages, for the ones that hold enough offers. */
export async function DeliveryLandingLinks({ slug, name }: { slug: string; name: string }) {
  if (!landingProduct(slug)) return null;
  const all = await getDeliveryLandingStats().catch(() => null);
  const kinds = Object.values(DELIVERY_KINDS).filter(kind => isIndexableLanding(all?.get(landingStatsKey(slug, kind.key))));
  if (!kinds.length) return null;
  return <aside className="priceai-product-guide">
    <div><small>按交付方式看</small><b>只想比较 {name} 的{kinds.map(kind => kind.label).join("或")}？</b><p>每种交付方式有单独的价格页，附常见价格区间和下单前要核对的事项。</p></div>
    <nav>{kinds.map(kind => <Link key={kind.key} href={landingPath(slug, kind.key)}>{landingHeading(name, kind)}　›</Link>)}</nav>
  </aside>;
}
