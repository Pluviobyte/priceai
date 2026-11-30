import { loadAnomalyState, reconcileOfferAnomalies } from './offer-anomaly-state.js';
import { isDeepStrictEqual } from 'node:util';
import { snapshotIdSql } from './snapshot-id.js';
import {latestCatalogRowSql} from './catalog-scope.js';
import { catalogContentHash, offerContentHash } from './publication-content.js';
import { and, eq, inArray, sql } from "drizzle-orm";
import { classifyOffer } from "@price-radar/classifier";
import { detectOfferAnomalies } from "@price-radar/anomaly-detector";
import {
  canonicalProducts,
  classificationOverrides,
  offerAttributes,
  offerAnomalies,
  offerMatches,
  offerPriceHistory,
  offers,
  merchants,
  publicationChannels,
  publishGenerations,
  rawOfferSnapshots,
  sources,
  type Database,
} from "@price-radar/database";
import { evaluateOfferEligibility } from "@price-radar/ranking";
import {
  offerAttributesSchema,
  rawOfferInputSchema,
  type ClassificationResult,
  type FreshnessState,
  type RawOfferInput,
} from "@price-radar/schema";

export const FULL_SNAPSHOT_INTERVAL_MS = 15 * 60_000;

export interface PublishOptions {
  channel?: string;
  now?: Date;
  allowEmpty?: boolean;
  forceGeneration?: boolean;
}

export interface PublishResult {
  generationId: string;
  previousGenerationId: string | null;
  offerCount: number;
  productCount: number;
  sourceCount: number;
  quarantinedCount: number;
  /** True when no new immutable snapshot was created; live offers still refresh. */
  unchanged: boolean;
  snapshotDeferredUntil?: string;
}

/** Raw rows read per round trip. Bounds the heap to one chunk of titles and
 * descriptions at a time, however large the catalogue grows. */
const PUBLISH_CHUNK_ROWS = 2_000;

type PublishTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type CurrentOffer = Pick<typeof offers.$inferSelect, "id" | "sourceId" | "sourceItemId" | "price" | "stockCount" | "stockState">;
type OfferValues = typeof offers.$inferInsert;

/** The live-offer write for one classified item, detached from its raw row. */
interface LiveOfferWrite {
  sourceId: string;
  sourceItemId: string;
  canonicalProductId: string;
  rawId: string;
  crawlRunId: string;
  price: RawOfferInput["price"];
  currency: RawOfferInput["currency"];
  stockCount: number | undefined;
  stockState: RawOfferInput["stockState"];
  availabilityState: NonNullable<OfferValues["availabilityState"]>;
  freshnessState: FreshnessState;
  riskFacts: ClassificationResult["attributes"]["riskFacts"];
  offerMode: ClassificationResult["attributes"]["offerMode"];
  productUrl: string;
  capturedAt: Date;
  classificationConfidence: string;
  quarantineReason: string | null;
  hasAnomalies: boolean;
  existing: CurrentOffer | undefined;
}

async function writeLiveOffer(tx: PublishTransaction, write: LiveOfferWrite, targetGenerationId: string, now: Date): Promise<void> {
  const [publishedOffer] = await tx
    .insert(offers)
    .values({
      sourceId: write.sourceId,
      sourceItemId: write.sourceItemId,
      canonicalProductId: write.canonicalProductId,
      latestRawSnapshotId: write.rawId,
      price: write.price,
      currency: write.currency,
      ...(write.stockCount !== undefined ? { stockCount: write.stockCount } : {}),
      stockState: write.stockState,
      availabilityState: write.availabilityState,
      freshnessState: write.freshnessState,
      riskFacts: write.riskFacts,
      offerMode: write.offerMode,
      productUrl: write.productUrl,
      lastSeenAt: write.capturedAt,
      offerVerifiedAt: write.capturedAt,
      lastCheckedAt: write.capturedAt,
      classificationConfidence: write.classificationConfidence,
      quarantineReason: write.quarantineReason,
      publishGenerationId: targetGenerationId,
    })
    .onConflictDoUpdate({
      target: [offers.sourceId, offers.sourceItemId],
      set: {
        canonicalProductId: write.canonicalProductId,
        latestRawSnapshotId: write.rawId,
        price: write.price,
        currency: write.currency,
        stockCount: write.stockCount ?? null,
        stockState: write.stockState,
        availabilityState: write.availabilityState,
        freshnessState: write.freshnessState,
        riskFacts: write.riskFacts,
        offerMode: write.offerMode,
        productUrl: write.productUrl,
        lastSeenAt: write.capturedAt,
        offerVerifiedAt: write.capturedAt,
        lastCheckedAt: write.capturedAt,
        classificationConfidence: write.classificationConfidence,
        quarantineReason: write.quarantineReason,
        publishGenerationId: targetGenerationId,
        updatedAt: now,
      },
    })
    .returning({ id: offers.id });
  if (!publishedOffer) throw new Error("offer_upsert_failed");
  if (write.hasAnomalies) {
    await tx
      .update(offerAnomalies)
      .set({ offerId: publishedOffer.id })
      .where(and(eq(offerAnomalies.rawOfferSnapshotId, write.rawId), sql`${offerAnomalies.offerId} is distinct from ${publishedOffer.id}::uuid`));
  }

  const existing = write.existing;
  const changed =
    !existing ||
    existing.price !== write.price ||
    existing.stockCount !== (write.stockCount ?? null) ||
    existing.stockState !== write.stockState;
  if (changed) {
    await tx.insert(offerPriceHistory).values({
      offerId: publishedOffer.id,
      price: write.price,
      currency: write.currency,
      ...(write.stockCount !== undefined ? { stockCount: write.stockCount } : {}),
      stockState: write.stockState,
      observedAt: now,
      crawlRunId: write.crawlRunId,
    });
  }
}

function freshnessFor(capturedAt: Date, now: Date): FreshnessState {
  const ageMs = now.getTime() - capturedAt.getTime();
  if (ageMs <= 6 * 60 * 60_000) return "fresh";
  if (ageMs <= 24 * 60 * 60_000) return "aging";
  return "stale";
}

export async function publishLatestSnapshots(
  db: Database,
  options: PublishOptions = {},
): Promise<PublishResult> {
  const channel = options.channel ?? "card_prices";
  const now = options.now ?? new Date();
  return db.transaction(async (tx) => {
    // Shared by publication, rollback and retention. Never queue behind another publisher.
    const lock = await tx.execute(sql`select pg_try_advisory_xact_lock(718231, 1) as acquired`);
    if (!lock.rows[0]?.acquired) throw new Error('publication_busy');
    // Identities only. Titles, descriptions and prior matches are read in bounded
    // chunks below: holding all of them for the whole transaction outgrew the heap.
    const rows = await tx
      .select({ rawId: rawOfferSnapshots.id, sourceId: sources.id, merchantId: sources.merchantId })
      .from(rawOfferSnapshots)
      .innerJoin(
        sources,
        and(
          eq(rawOfferSnapshots.sourceId, sources.id),
          latestCatalogRowSql,
        ),
      )
      .where(eq(sources.enabled, true));

    if (rows.length === 0 && !options.allowEmpty) {
      throw new Error("publish_refused_empty_snapshot");
    }

    const products = await tx.select().from(canonicalProducts);
    const merchantRows = await tx.select({ id: merchants.id, name: merchants.name }).from(merchants);
    const merchantNames = new Map(merchantRows.map(row => [row.id, row.name]));
    const productBySlug = new Map(products.map((product) => [product.slug, product]));
    const productById = new Map(products.map((product) => [product.id, product]));
    const overrides = await tx
      .select()
      .from(classificationOverrides)
      .where(eq(classificationOverrides.active, true));
    const overrideBySourceItem = new Map(
      overrides.map((override) => [
        `${override.sourceId}:${override.sourceItemId}`,
        override,
      ]),
    );

    const [publication] = await tx
      .select()
      .from(publicationChannels)
      .where(eq(publicationChannels.channel, channel))
      .limit(1);
    const previousGenerationId = publication?.currentGenerationId ?? null;
    const [previous] = previousGenerationId ? await tx.select().from(publishGenerations)
      .where(eq(publishGenerations.id, previousGenerationId)).limit(1) : [];
    // Persisted publication time, read under the publication lock: restarts and
    // rollback to an older current pointer must not bypass the rolling limit.
    const latest = await tx.execute(sql`select max(published_at) as published_at
      from publish_generations where channel=${channel}`);
    const lastSnapshotAt = latest.rows[0]?.published_at ?? previous?.publishedAt;
    const nextSnapshotAt = lastSnapshotAt ? (lastSnapshotAt instanceof Date ? lastSnapshotAt.getTime() : new Date(String(lastSnapshotAt)).getTime()) + FULL_SNAPSHOT_INTERVAL_MS : 0;
    const intervalBlocked = !!previous && now.getTime() < nextSnapshotAt;
    // Only legacy releases without a fingerprint can need the original backfill.
    if (previousGenerationId && !previous?.contentHash && !intervalBlocked) {
      await tx.execute(sql`
        insert into published_offer_snapshots (
          id,publish_generation_id,offer_id,source_id,source_item_id,canonical_product_id,
          latest_raw_snapshot_id,price,currency,stock_count,stock_state,availability_state,
          freshness_state,risk_facts,offer_mode,product_url,first_seen_at,last_seen_at,
          offer_verified_at,last_checked_at,classification_confidence,quarantine_reason,captured_at
        )
        select ${snapshotIdSql(now)},${previousGenerationId}::uuid,id,source_id,source_item_id,canonical_product_id,
          latest_raw_snapshot_id,price,currency,stock_count,stock_state,availability_state,
          freshness_state,risk_facts,offer_mode,product_url,first_seen_at,last_seen_at,
          offer_verified_at,last_checked_at,classification_confidence,quarantine_reason,${now}
        from offers where publish_generation_id=${previousGenerationId}::uuid
        on conflict (publish_generation_id,source_id,source_item_id) do nothing
      `);
    }
    // Read current rows once; a publication otherwise performs one lookup per item.
    const currentOffers = await tx.select({id:offers.id,sourceId:offers.sourceId,
      sourceItemId:offers.sourceItemId,price:offers.price,stockCount:offers.stockCount,
      stockState:offers.stockState}).from(offers);
    const existingOffers = new Map(currentOffers.map(offer => [JSON.stringify([offer.sourceId,offer.sourceItemId]),offer]));
    const productIds = new Set<string>();
    const sourceIds = new Set<string>();
    let offerCount = 0;
    let quarantinedCount = 0;
    const contentHashes: string[] = [];
    const retainedLiveIds: string[] = [];
    const liveOfferWrites: LiveOfferWrite[] = [];

    for (let offset = 0; offset < rows.length; offset += PUBLISH_CHUNK_ROWS) {
     const chunk = rows.slice(offset, offset + PUBLISH_CHUNK_ROWS);
     const chunkRawIds = chunk.map(identity => identity.rawId);
     const rawById = new Map((await tx.select().from(rawOfferSnapshots)
       .where(inArray(rawOfferSnapshots.id, chunkRawIds))).map(rawRow => [rawRow.id, rawRow]));
     const priorMatches = new Map<string, {match:typeof offerMatches.$inferSelect; attributes:typeof offerAttributes.$inferSelect|null}>();
     const previousRows=await tx.select({match:offerMatches,attributes:offerAttributes})
       .from(offerMatches).leftJoin(offerAttributes,eq(offerAttributes.offerMatchId,offerMatches.id))
       .where(inArray(offerMatches.rawOfferSnapshotId,chunkRawIds));
     for(const previousRow of previousRows) priorMatches.set(previousRow.match.rawOfferSnapshotId,previousRow);
     const anomalyState = await loadAnomalyState(tx, [...rawById.values()].map(rawRow => ({ sourceId: rawRow.sourceId, sourceItemId: rawRow.sourceItemId, rawId: rawRow.id })));
     for (const identity of chunk) {
      const rawRow = rawById.get(identity.rawId);
      // Removed with its source after the identity read; it is no longer part of the catalogue.
      if (!rawRow) continue;
      const row = { raw: rawRow, source: { id: identity.sourceId, merchantId: identity.merchantId } };
      const raw = rawOfferInputSchema.parse({
        sourceItemId: row.raw.sourceItemId,
        rawTitle: row.raw.rawTitle,
        ...(row.raw.rawDescription ? { rawDescription: row.raw.rawDescription } : {}),
        ...(row.raw.rawCategory ? { rawCategory: row.raw.rawCategory } : {}),
        rawPriceText: row.raw.rawPriceText,
        price: row.raw.rawPriceNumeric,
        currency: row.raw.currency,
        ...(row.raw.rawStock !== null ? { rawStock: row.raw.rawStock } : {}),
        ...(row.raw.stockCount !== null ? { stockCount: row.raw.stockCount } : {}),
        stockState: row.raw.stockStateHint,
        productUrl: row.raw.productUrl,
        ...(row.raw.sourceUpdatedAt
          ? { sourceUpdatedAt: row.raw.sourceUpdatedAt.toISOString() }
          : {}),
        capturedAt: row.raw.capturedAt.toISOString(),
        rawPayloadHash: row.raw.rawPayloadHash,
      });
      const existing = existingOffers.get(JSON.stringify([row.source.id,raw.sourceItemId]));
      const automaticClassification = classifyOffer(raw);
      const classificationOverride = overrideBySourceItem.get(
        `${row.source.id}:${raw.sourceItemId}`,
      );
      let classification: ClassificationResult = automaticClassification;
      if (classificationOverride) {
        const overrideProduct = classificationOverride.canonicalProductId
          ? productById.get(classificationOverride.canonicalProductId)
          : undefined;
        const attributes = offerAttributesSchema.safeParse({
          ...automaticClassification.attributes,
          ...classificationOverride.attributeOverrides,
        });
        classification = {
          ...automaticClassification,
          canonicalProductSlug:
            classificationOverride.decision === "reject"
              ? null
              : overrideProduct?.slug ?? automaticClassification.canonicalProductSlug,
          attributes: attributes.success
            ? attributes.data
            : automaticClassification.attributes,
          confidence: 1,
          matchedRules: [
            ...automaticClassification.matchedRules,
            `manual:${classificationOverride.decision}`,
          ],
          conflictingSignals: attributes.success
            ? automaticClassification.conflictingSignals
            : [
                ...automaticClassification.conflictingSignals,
                "invalid_manual_attribute_override",
              ],
          requiresReview: false,
        };
      }
      const product = classification.canonicalProductSlug
        ? productBySlug.get(classification.canonicalProductSlug)
        : undefined;
      const reviewStatus = classificationOverride
        ? classificationOverride.decision === "reject"
          ? "rejected"
          : "manual_approved"
        : classification.requiresReview
          ? "pending"
          : "auto_approved";
      const detectedAnomalies = classificationOverride?.decision === "reject"
        ? []
        : detectOfferAnomalies({
            price: raw.price,
            ...(raw.stockCount !== undefined ? { stockCount: raw.stockCount } : {}),
            stockState: raw.stockState,
            classificationConfidence: classification.confidence,
            canonicalProductSlug: classification.canonicalProductSlug,
            ...(existing ? { previousPrice: existing.price } : {}),
          });
      await reconcileOfferAnomalies(tx, anomalyState, {
        sourceId: row.source.id, sourceItemId: raw.sourceItemId, rawId: row.raw.id,
        ...(existing ? { offerId: existing.id } : {}),
      }, detectedAnomalies, now);
      const previousMatch=priorMatches.get(row.raw.id);
      const matchValues={canonicalProductId:product?.id??null,
        confidence:String(classification.confidence),matchedRules:classification.matchedRules,
        conflictingSignals:classification.conflictingSignals,classifierVersion:classification.classifierVersion,reviewStatus};
      const sameMatch=previousMatch && Number(previousMatch.match.confidence)===Number(matchValues.confidence)
        && Object.entries(matchValues).filter(([key])=>key!=='confidence').every(([key,value])=>
          isDeepStrictEqual(previousMatch.match[key as keyof typeof previousMatch.match],value));
      const [match] = sameMatch ? [previousMatch.match] : await tx
        .insert(offerMatches).values({rawOfferSnapshotId:row.raw.id,...matchValues})
        .onConflictDoUpdate({target:offerMatches.rawOfferSnapshotId,set:matchValues})
        .returning({id:offerMatches.id});
      if(!match) throw new Error('offer_match_upsert_failed');

      const attributes = classification.attributes;
      const attributeValues={
            offerMode: attributes.offerMode,
            durationDays: attributes.durationDays ?? null,
            region: attributes.region ?? null,
            accountOwnership: attributes.accountOwnership,
            phoneBound: attributes.phoneBound ?? null,
            emailType: attributes.emailType ?? null,
            warrantyType: attributes.warrantyType,
            warrantyHours: attributes.warrantyHours ?? null,
            autoDelivery: attributes.autoDelivery ?? null,
            webAvailable: attributes.webAvailable ?? null,
            desktopAvailable: attributes.desktopAvailable ?? null,
            apiAvailable: attributes.apiAvailable ?? null,
            shared: attributes.shared ?? null,
            invoiceAvailable: attributes.invoiceAvailable ?? null,
            riskFacts: attributes.riskFacts,
      };
      const sameAttributes=previousMatch?.attributes && Object.entries(attributeValues).every(([key,value])=>
        isDeepStrictEqual(previousMatch.attributes![key as keyof typeof previousMatch.attributes],value));
      if(!sameAttributes) await tx.insert(offerAttributes).values({offerMatchId:match.id,...attributeValues})
        .onConflictDoUpdate({target:offerAttributes.offerMatchId,set:attributeValues});

      if (!product) {
        quarantinedCount += 1;
        continue;
      }

      const freshnessState = freshnessFor(row.raw.capturedAt, now);
      const eligibility = evaluateOfferEligibility({
        price: raw.price,
        ...(raw.stockCount !== undefined ? { stockCount: raw.stockCount } : {}),
        stockState: raw.stockState,
        freshnessState,
        classificationConfidence: classification.confidence,
        offerMode: attributes.offerMode,
      });
      const quarantineReason = eligibility.reasons.length
        ? eligibility.reasons.join(",")
        : null;
      if (eligibility.availabilityState === "quarantined") quarantinedCount += 1;
      contentHashes.push(offerContentHash({
        sourceId: row.source.id, sourceItemId: raw.sourceItemId,
        productId: product.id, productName: product.displayName, productSlug: product.slug,
        merchantName: row.source.merchantId ? merchantNames.get(row.source.merchantId) : null,
        price: raw.price, currency: raw.currency,
        stockCount: raw.stockCount ?? null, stockState: raw.stockState,
        rawTitle: raw.rawTitle, rawPriceText: raw.rawPriceText,
        rawDescription: raw.rawDescription ?? null, rawCategory: raw.rawCategory ?? null,
        productUrl: raw.productUrl, attributes, freshnessState,
        availabilityState: eligibility.availabilityState, quarantineReason,
        classificationConfidence: classification.confidence,
      }));

      if (existing) retainedLiveIds.push(existing.id);
      // Written after the generation is decided. Keep only the fields that write
      // needs, so the raw row and its description can be released with the chunk.
      liveOfferWrites.push({
        sourceId: row.source.id,
        sourceItemId: raw.sourceItemId,
        canonicalProductId: product.id,
        rawId: row.raw.id,
        crawlRunId: row.raw.crawlRunId,
        price: raw.price,
        currency: raw.currency,
        stockCount: raw.stockCount,
        stockState: raw.stockState,
        availabilityState: eligibility.availabilityState,
        freshnessState,
        riskFacts: attributes.riskFacts,
        offerMode: attributes.offerMode,
        productUrl: raw.productUrl,
        capturedAt: row.raw.capturedAt,
        classificationConfidence: String(classification.confidence),
        quarantineReason,
        hasAnomalies: detectedAnomalies.length > 0,
        existing,
      });

      offerCount += 1;
      productIds.add(product.id);
      sourceIds.add(row.source.id);
     }
    }

    if (offerCount === 0 && !options.allowEmpty) {
      throw new Error("publish_refused_no_classified_offers");
    }
    const contentHash = catalogContentHash(contentHashes);
    const unchanged = !options.forceGeneration && previous?.snapshotState === 'retained' && previous.contentHash === contentHash;
    const reuseSnapshot = unchanged || intervalBlocked;
    const [generation] = reuseSnapshot && previous ? [{id: previous.id}] : await tx.insert(publishGenerations)
      .values({status:'staging',previousGenerationId,channel,generatedAt:now}).returning({id:publishGenerations.id});
    if (!generation) throw new Error('publish_generation_insert_failed');
    // Decide the version before writing offers: one live update per item, no temporary version or second rewrite.
    if (reuseSnapshot && previous) {
      // Reusing a snapshot pointer must not leave removed/unclassified offers live.
      // Only detach absent rows; immutable snapshots and price history stay intact.
      await tx.execute(sql`update offers set publish_generation_id=null,updated_at=${now}
        where publish_generation_id=${previous.id}::uuid and id not in
          (select value::uuid from jsonb_array_elements_text(${JSON.stringify(retainedLiveIds)}::jsonb))`);
    }
    for (const write of liveOfferWrites) await writeLiveOffer(tx, write, generation.id, now);
    if (reuseSnapshot && previous) {
      await tx.update(publicationChannels).set({updatedAt:now}).where(eq(publicationChannels.channel,channel));
      return { generationId: previous.id, previousGenerationId: previous.previousGenerationId,
        offerCount, productCount: productIds.size, sourceCount: sourceIds.size, quarantinedCount, unchanged: true,
        ...(!unchanged && intervalBlocked ? {snapshotDeferredUntil:new Date(nextSnapshotAt).toISOString()} : {}) };
    }
    // Compute the legacy price/status comparison once, not sixty times on each admin page visit.
    const comparison = !previous || previous.snapshotState === 'retained' ? await tx.execute(sql`
      with current_rows as (
        select source_id,source_item_id,price,currency,stock_state,availability_state
        from offers where publish_generation_id=${generation.id}::uuid
      ), previous_rows as (
        select source_id,source_item_id,price,currency,stock_state,availability_state
        from published_offer_snapshots where publish_generation_id=${previousGenerationId}::uuid
      ) select count(*) filter(where p.source_id is null)::int as added,
        count(*) filter(where c.source_id is null)::int as removed,
        count(*) filter(where p.source_id is not null and c.source_id is not null and
          (c.price,c.currency,c.stock_state,c.availability_state) is distinct from
          (p.price,p.currency,p.stock_state,p.availability_state))::int as changed
      from current_rows c full join previous_rows p using(source_id,source_item_id)
    `) : null;
    const delta = comparison?.rows[0] as {added:number;removed:number;changed:number} | undefined;
    await tx.execute(sql`
      insert into published_offer_snapshots (
        id,publish_generation_id,offer_id,source_id,source_item_id,canonical_product_id,
        latest_raw_snapshot_id,price,currency,stock_count,stock_state,availability_state,
        freshness_state,risk_facts,offer_mode,product_url,first_seen_at,last_seen_at,
        offer_verified_at,last_checked_at,classification_confidence,quarantine_reason,captured_at
      )
      select ${snapshotIdSql(now)},${generation.id}::uuid,id,source_id,source_item_id,canonical_product_id,
        latest_raw_snapshot_id,price,currency,stock_count,stock_state,availability_state,
        freshness_state,risk_facts,offer_mode,product_url,first_seen_at,last_seen_at,
        offer_verified_at,last_checked_at,classification_confidence,quarantine_reason,${now}
      from offers where publish_generation_id=${generation.id}::uuid
      on conflict (publish_generation_id,source_id,source_item_id) do nothing
    `);
    await tx
      .update(publishGenerations)
      .set({
        status: "published",
        publishedAt: now,
        offerCount,
        productCount: productIds.size,
        sourceCount: sourceIds.size,
        contentHash,
        addedCount: delta?.added ?? null,
        removedCount: delta?.removed ?? null,
        changedCount: delta?.changed ?? null,
      })
      .where(eq(publishGenerations.id, generation.id));
    if (previousGenerationId) {
      await tx
        .update(publishGenerations)
        .set({ status: "superseded" })
        .where(eq(publishGenerations.id, previousGenerationId));
    }
    await tx
      .insert(publicationChannels)
      .values({
        channel,
        currentGenerationId: generation.id,
        previousGenerationId,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: publicationChannels.channel,
        set: {
          currentGenerationId: generation.id,
          previousGenerationId,
          updatedAt: now,
        },
      });

    return {
      generationId: generation.id,
      previousGenerationId,
      offerCount,
      productCount: productIds.size,
      sourceCount: sourceIds.size,
      quarantinedCount,
      unchanged: false,
    };
  });
}
