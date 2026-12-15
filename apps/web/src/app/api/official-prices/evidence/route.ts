import { findEvidence, officialEvidenceLines } from "@/lib/official-evidence";
import { getOfficialSubscriptionSnapshot } from "@/lib/public-pricing";

export const dynamic = "force-dynamic";

const field = (value: string | null) => value && value.length <= 80 ? value : null;

/**
 * The lines behind one comparison cell's "来源与核验". Reads the same in-process snapshot the
 * page was rendered from, so opening a cell costs no database query.
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const vendor = field(params.get("vendor")), planCode = field(params.get("plan"));
  const channel = field(params.get("channel")), countryCode = field(params.get("region"));
  if (!vendor || !planCode || !channel || !countryCode) return Response.json({ error: "invalid_cell" }, { status: 400 });
  const snapshot = await getOfficialSubscriptionSnapshot();
  // Without prices there is nothing to cite; let the cell offer a retry instead of caching a blank.
  if (!snapshot.available) return Response.json({ error: "unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  const { row, check } = findEvidence({ vendor, planCode, channel, countryCode }, snapshot.prices, snapshot.checks);
  return Response.json({ lines: officialEvidenceLines(row, check) }, {
    headers: { "Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex" },
  });
}
