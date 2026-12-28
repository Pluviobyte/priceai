export interface WorkerConfig {
  databaseUrl: string;
  redisUrl: string;
  concurrency: number;
  schedulerIntervalMs: number;
  priceRefreshIntervalMs: number;
  officialSubscriptionRefreshIntervalMs: number;
  /** Channel worker: pause between cycles of discovery → vetting → crawl → publish. */
  channelWorkerTickMs: number;
  /** Channel worker: how often public shop directories and platform marketplaces are re-read. */
  sourceDirectoryImportIntervalMs: number;
  /** Channel worker: candidates vetted per cycle (each one costs a probe and a trial crawl). */
  candidateVettingBatch: number;
  /** Channel worker: due sources crawled per cycle. */
  channelCrawlBatch: number;
  channelPlatformConcurrency: number;
  /** Idle window after a successful publication, while collection keeps running. */
  channelPublishCooldownMs: number;
  /** Channel worker: delete published snapshots the retention policy no longer keeps. */
  snapshotRetentionEnabled: boolean;
  /** Every published version younger than this many hours keeps its snapshot. */
  snapshotRetentionDenseHours: number;
  /** Older than that, the last version of each UTC day keeps its snapshot for this many days. */
  snapshotRetentionCheckpointDays: number;
  /** Snapshot rows deleted per retention run; a run starts every minute while a backlog remains. */
  snapshotRetentionRunRows: number;
  /** Channel worker: delete unreferenced raw_offer_snapshots older than rawSnapshotRetentionDays. */
  rawSnapshotRetentionEnabled: boolean;
  rawSnapshotRetentionDays: number;
  rawSnapshotRetentionRunRows: number;
  /** Channel worker: age after which a source quality profile is recomputed. */
  qualityProfileMaxAgeMs: number;
  /** Master switch for automatic source discovery and vetting. */
  sourceDiscoveryEnabled: boolean;
  /** Autonomous discovery channels that need no third-party API. */
  linkDiscoveryEnabled: boolean;
  telegramDiscoveryEnabled: boolean;
  githubDiscoveryEnabled: boolean;
  githubDiscoveryTopics: string[];
  /** Opt-in: the 16688 marketplace list is switched off upstream. Shop crawls do not use it. */
  sixteen688MarketplaceEnabled: boolean;
  /** Read every 16688 marketplace category (AI-looking goods only outside the AI category). */
  sixteen688AllCategories: boolean;
  autonomousDiscoveryIntervalMs: number;
  browserExecutablePath?: string;
  notificationWebhookUrl?: string;
  notificationWebhookSecret?: string;
  objectStorageEndpoint: string;
  objectStorageRegion: string;
  objectStorageBucket: string;
  objectStorageAccessKey: string;
  objectStorageSecretKey: string;
  /** True only when object storage was configured explicitly; the channel worker then stores raw manifests. */
  objectStorageConfigured: boolean;
}

function positiveNumber(value: string | undefined, fallback: number): number {
  const parsed = value === undefined || value === "" ? Number.NaN : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function publicationCooldown(value: string | undefined): number {
  const parsed = value === undefined || value === '' ? Number.NaN : Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.min(60_000, Math.floor(parsed)) : 30_000;
}

export function readWorkerConfig(
  env: NodeJS.ProcessEnv = process.env,
): WorkerConfig {
  return {
    databaseUrl:
      env.WORKER_DATABASE_URL ?? env.DATABASE_URL ??
      "postgresql://price_radar:price_radar@127.0.0.1:5433/price_radar",
    redisUrl: env.REDIS_URL ?? "redis://localhost:6379",
    concurrency: Number(env.WORKER_CONCURRENCY ?? 4),
    schedulerIntervalMs: Number(env.SCHEDULER_INTERVAL_MS ?? 30_000),
    priceRefreshIntervalMs: Number(env.PRICE_REFRESH_INTERVAL_MS ?? 60 * 60 * 1_000),
    officialSubscriptionRefreshIntervalMs: Number(env.OFFICIAL_SUBSCRIPTION_REFRESH_INTERVAL_MS ?? 24 * 60 * 60 * 1_000),
    channelWorkerTickMs: positiveNumber(env.CHANNEL_WORKER_TICK_MS, 5_000),
    sourceDirectoryImportIntervalMs: positiveNumber(env.SOURCE_DIRECTORY_IMPORT_INTERVAL_MS, 24 * 60 * 60 * 1_000),
    candidateVettingBatch: positiveNumber(env.CANDIDATE_VETTING_BATCH, 20),
    channelCrawlBatch: positiveNumber(env.CHANNEL_CRAWL_BATCH, 50),
    channelPlatformConcurrency: Math.min(8, Math.max(1, Math.floor(positiveNumber(env.CHANNEL_PLATFORM_CONCURRENCY, 4)))),
    channelPublishCooldownMs: publicationCooldown(env.CHANNEL_PUBLISH_COOLDOWN_MS),
    snapshotRetentionEnabled: (env.SNAPSHOT_RETENTION_ENABLED ?? "true").toLowerCase() !== "false",
    snapshotRetentionDenseHours: Math.max(1, positiveNumber(env.SNAPSHOT_RETENTION_DENSE_HOURS, 48)),
    snapshotRetentionCheckpointDays: Math.max(2, Math.floor(positiveNumber(env.SNAPSHOT_RETENTION_CHECKPOINT_DAYS, 3_650))),
    snapshotRetentionRunRows: Math.min(200_000, Math.max(1_000, Math.floor(positiveNumber(env.SNAPSHOT_RETENTION_RUN_ROWS, 10_000)))),
    rawSnapshotRetentionEnabled: (env.RAW_SNAPSHOT_RETENTION_ENABLED ?? "true").toLowerCase() !== "false",
    rawSnapshotRetentionDays: Math.max(2, Math.floor(positiveNumber(env.RAW_SNAPSHOT_RETENTION_DAYS, 7))),
    rawSnapshotRetentionRunRows: Math.min(100_000, Math.max(500, Math.floor(positiveNumber(env.RAW_SNAPSHOT_RETENTION_RUN_ROWS, 10_000)))),
    qualityProfileMaxAgeMs: positiveNumber(env.QUALITY_PROFILE_MAX_AGE_MS, 7 * 24 * 60 * 60 * 1_000),
    sourceDiscoveryEnabled: (env.SOURCE_DISCOVERY_ENABLED ?? "true").toLowerCase() !== "false",
    linkDiscoveryEnabled: (env.LINK_DISCOVERY_ENABLED ?? "true").toLowerCase() !== "false",
    telegramDiscoveryEnabled: (env.TELEGRAM_DISCOVERY_ENABLED ?? "true").toLowerCase() !== "false",
    githubDiscoveryEnabled: (env.GITHUB_DISCOVERY_ENABLED ?? "true").toLowerCase() !== "false",
    githubDiscoveryTopics: (env.GITHUB_DISCOVERY_TOPICS ?? "").split(",").map((item) => item.trim()).filter(Boolean),
    sixteen688MarketplaceEnabled: (env.SIXTEEN688_MARKETPLACE_ENABLED ?? "false").toLowerCase() === "true",
    sixteen688AllCategories: (env.SIXTEEN688_ALL_CATEGORIES ?? "true").toLowerCase() !== "false",
    autonomousDiscoveryIntervalMs: positiveNumber(env.AUTONOMOUS_DISCOVERY_INTERVAL_MS, 24 * 60 * 60 * 1_000),
    ...(env.BROWSER_EXECUTABLE_PATH
      ? { browserExecutablePath: env.BROWSER_EXECUTABLE_PATH }
      : {}),
    ...(env.NOTIFICATION_WEBHOOK_URL
      ? { notificationWebhookUrl: env.NOTIFICATION_WEBHOOK_URL }
      : {}),
    ...(env.NOTIFICATION_WEBHOOK_SECRET
      ? { notificationWebhookSecret: env.NOTIFICATION_WEBHOOK_SECRET }
      : {}),
    objectStorageEndpoint: env.OBJECT_STORAGE_ENDPOINT ?? "http://127.0.0.1:9000",
    objectStorageRegion: env.OBJECT_STORAGE_REGION ?? "auto",
    objectStorageBucket: env.OBJECT_STORAGE_BUCKET ?? "price-radar-snapshots",
    objectStorageAccessKey: env.OBJECT_STORAGE_ACCESS_KEY ?? "minio",
    objectStorageSecretKey: env.OBJECT_STORAGE_SECRET_KEY ?? "minio-secret",
    objectStorageConfigured: Boolean(env.OBJECT_STORAGE_ENDPOINT && env.OBJECT_STORAGE_ACCESS_KEY && env.OBJECT_STORAGE_SECRET_KEY),
  };
}
