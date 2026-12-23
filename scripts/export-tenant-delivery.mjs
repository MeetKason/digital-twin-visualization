#!/usr/bin/env node
/**
 * 导出指定租户的运行时场景包 JSON，便于与离线安装包配套迁移。
 * 支持文件仓库（platform.json）与 PostgreSQL（--database-url / DATABASE_URL）。
 */
import { mkdir, readFile, writeFile, readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { tsImport } from "tsx/esm/api";
const { ScenarioPackSchema } = await tsImport("../packages/contracts/src/scenario.ts", import.meta.url);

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
    "用法: node scripts/export-tenant-delivery.mjs --tenant <tenantId> [--out <dir>] [--data <platform-data-dir>] [--database-url <url>] [--draft]",
  );
  process.exit(2);
}

const exported = [];
let source = { mode: "file-repository", platformDataDir: dataDir };

await mkdir(outputDir, { recursive: true });
if ((await readdir(outputDir)).length) throw new Error("交付目录必须为空，请指定新目录");
await mkdir(join(outputDir, "scenario-packs"));
const skipped = [];
const selection = args.includes("--draft") ? "draft" : "published";

async function writeScenarioDocument(sceneId, revision, document) {
  if (!/^[a-zA-Z0-9_-]+$/.test(sceneId)) throw new Error("场景 ID 不合法");
  if (!document[selection]) {
    skipped.push({ sceneId, reason: selection === "published" ? "尚未发布，使用 --draft 可导出草稿" : "没有草稿" });
    return;
  }
  const pack = ScenarioPackSchema.parse(document[selection]);
  if (pack.scene.id !== sceneId) throw new Error("场景包 ID 与记录不一致");
  const relativePath = `scenario-packs/${sceneId}.json`;
  await writeFile(join(outputDir, relativePath), JSON.stringify(pack, null, 2), "utf8");
  exported.push({ sceneId, revision, selection, path: relativePath });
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
  selection,
  skipped,
  scenarioDocuments: exported,
  nextSteps: [
    "将本目录与 deploy/README-offline.md 中的离线安装包一并传输到目标服务器",
    "安装后由平台管理员在「系统管理 → 场景包」导入 scenario-packs/*.json 并发布",
    "此包仅含场景配置。整库与文件卷恢复会覆盖目标环境，不能用于向现有多租户环境追加客户",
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

for (const item of skipped) console.warn(`跳过 ${item.sceneId}，${item.reason}`);
