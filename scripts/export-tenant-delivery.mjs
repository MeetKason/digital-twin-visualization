#!/usr/bin/env node
/**
 * 导出指定租户的运行时场景包 JSON，便于与离线安装包配套迁移。
 * 支持文件仓库（platform.json）与 PostgreSQL（--database-url / DATABASE_URL）。
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const tenantIndex = args.indexOf("--tenant");
const outIndex = args.indexOf("--out");
const dataIndex = args.indexOf("--data");
const databaseIndex = args.indexOf("--database-url");
const tenant = tenantIndex >= 0 ? args[tenantIndex + 1] : null;
const outputDir = resolve(
  outIndex >= 0 ? args[outIndex + 1] : join(repo, "work/tenant-delivery"),
);
const dataDir = resolve(
  dataIndex >= 0
    ? args[dataIndex + 1]
    : process.env.PLATFORM_DATA_DIR ?? join(repo, "apps/core-api/.data"),
);
const databaseUrl =
  (databaseIndex >= 0 ? args[databaseIndex + 1] : null) ??
  process.env.DATABASE_URL ??
  null;

if (!tenant) {
  console.error(
    "用法: node scripts/export-tenant-delivery.mjs --tenant <tenantId> [--out <dir>] [--data <platform-data-dir>] [--database-url <url>]",
  );
  process.exit(2);
}

const exported = [];
let source = { mode: "file-repository", platformDataDir: dataDir };

await mkdir(join(outputDir, "scenario-packs"), { recursive: true });

async function writeScenarioDocument(sceneId, revision, document) {
  const target = join(outputDir, "scenario-packs", `${sceneId}.json`);
  await writeFile(target, JSON.stringify(document, null, 2), "utf8");
  exported.push({ sceneId, revision, path: target });
}

async function exportFromFileRepository() {
  const platformPath = join(dataDir, "platform.json");
  const raw = JSON.parse(await readFile(platformPath, "utf8"));
  const configurations = raw.configurations ?? {};
  for (const [scopeKey, record] of Object.entries(configurations)) {
    let parsed;
    try {
      parsed = JSON.parse(scopeKey);
    } catch {
      continue;
    }
    const [scopeTenant, configKey] = parsed;
    if (scopeTenant !== tenant || typeof configKey !== "string") continue;
    if (!configKey.startsWith("scenario:")) continue;
    const sceneId = configKey.slice("scenario:".length);
    const document = record?.data;
    if (!document) continue;
    await writeScenarioDocument(sceneId, record.revision ?? null, document);
  }
}

async function exportFromPostgres() {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const result = await client.query(
      "SELECT config_key, revision, data FROM platform_configuration WHERE tenant_id = $1 AND config_key LIKE 'scenario:%'",
      [tenant],
    );
    for (const row of result.rows) {
      const sceneId = String(row.config_key).slice("scenario:".length);
      if (!row.data) continue;
      await writeScenarioDocument(sceneId, row.revision ?? null, row.data);
    }
  } finally {
    await client.end();
  }
  source = { mode: "postgresql", databaseUrl: "<redacted>" };
}

if (databaseUrl) {
  await exportFromPostgres();
} else {
  await exportFromFileRepository();
}

const manifest = {
  format: "dtv-tenant-delivery",
  version: 1,
  tenantId: tenant,
  exportedAt: new Date().toISOString(),
  source,
  scenarioDocuments: exported,
  nextSteps: [
    "将本目录与 deploy/README-offline.md 中的离线安装包一并传输到目标服务器",
    "安装后由平台管理员在「系统管理 → 场景包」导入 scenario-packs/*.json 并发布",
    "业务站点、模型与附件请使用 scripts/backup.sh / restore.sh 成套迁移",
  ],
};

await writeFile(
  join(outputDir, "DELIVERY_MANIFEST.json"),
  JSON.stringify(manifest, null, 2),
  "utf8",
);

console.log(
  `已导出 ${exported.length} 份场景配置到 ${outputDir}（不含业务二进制与数据库）。`,
);
