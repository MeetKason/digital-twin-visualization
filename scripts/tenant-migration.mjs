#!/usr/bin/env node
/** Export/import one tenant's scene configuration, business JSON and authorized file volume. */
import pg from "pg";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile, readdir, cp, stat, rename } from "node:fs/promises";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const command = args[0];
const value = (key, fallback) => {
  const index = args.indexOf(key);
  return index >= 0 ? args[index + 1] : fallback;
};
const tenant = value("--tenant");
const url = value("--database-url", process.env.DATABASE_URL);
const filesRoot = resolve(value("--files", process.env.PLATFORM_FILES_DIR ?? "apps/core-api/.data/files"));
const output = resolve(value("--out", "work/tenant-migration"));
const input = resolve(value("--in", output));
const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const client = new pg.Client({ connectionString: url });
const safe = (text) => {
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(text ?? "")) throw new Error("租户或地区标识格式错误");
  return text;
};
const scopeDir = (id, scene) => join(filesRoot, createHash("sha256").update(JSON.stringify([id, scene])).digest("hex"));
const digest = (buffer) => createHash("sha256").update(buffer).digest("hex");
if (!["export", "inspect", "import"].includes(command) || !tenant || !url) {
  console.error("用法: node scripts/tenant-migration.mjs <export|inspect|import> --tenant ID --database-url URL [--out DIR] [--in DIR] [--files DIR]");
  process.exit(2);
}
safe(tenant);
const manifestPath = join(input, "TENANT_MIGRATION.json");
const lockPath = join(repo, ".tenant-migration.lock");
let lock;
try {
  lock = await import("node:fs/promises").then(({ open }) => open(lockPath, "wx", 0o600));
  await client.connect();
  if (command === "export") {
    await mkdir(output, { recursive: true });
    if ((await readdir(output)).length) throw new Error("导出目录必须为空");
    const configurations = await client.query(
      "SELECT config_key,revision,data FROM platform_configuration WHERE tenant_id=$1 ORDER BY config_key", [tenant]);
    const businesses = await client.query(
      "SELECT scene_id,revision,data FROM scene_business WHERE tenant_id=$1 ORDER BY scene_id", [tenant]);
    const scenes = new Set([...configurations.rows.map((r) => r.config_key.startsWith("scenario:") ? r.config_key.slice(9) : null), ...businesses.rows.map((r) => r.scene_id)].filter(Boolean));
    const sceneRows = [];
    for (const rawScene of scenes) {
      const scene = safe(rawScene);
      const directory = join(output, "scenes", scene);
      await mkdir(join(directory, "files"), { recursive: true });
      const assets = await client.query("SELECT data FROM scene_asset WHERE tenant_id=$1 AND scene_id=$2", [tenant, scene]);
      const assetsData = assets.rows.map((row) => row.data);
      const inventory = [];
      const sourceDir = scopeDir(tenant, scene);
      let ids = [];
      try { ids = await readdir(sourceDir); } catch (error) { if (error.code !== "ENOENT") throw error; }
      for (const id of ids.filter((name) => name.startsWith("srv_"))) {
        const folder = join(sourceDir, id);
        const meta = JSON.parse(await readFile(join(folder, "meta.json"), "utf8"));
        const bytes = await readFile(join(folder, "content"));
        if (bytes.length !== meta.size) throw new Error(`文件大小不符: ${scene}/${id}`);
        await cp(folder, join(directory, "files", id), { recursive: true });
        inventory.push({ id, name: meta.name, size: bytes.length, sha256: digest(bytes), referenced: assetsData.some((asset) => asset.blobId === id) });
      }
      for (const asset of assetsData) {
        if (asset.blobId?.startsWith("srv_") && !inventory.some((file) => file.id === asset.blobId))
          throw new Error(`业务引用文件缺失: ${scene}/${asset.blobId}`);
      }
      sceneRows.push({ sceneId: scene, business: businesses.rows.find((r) => r.scene_id === scene) ?? null,
        configurations: configurations.rows.filter((r) => r.config_key === `scenario:${scene}`), files: inventory });
    }
    const bundle = { format: "dtv-tenant-migration", version: 1, sourceTenant: tenant, exportedAt: new Date().toISOString(), scenes: sceneRows };
    await writeFile(join(output, "tenant-data.json"), JSON.stringify(bundle, null, 2), { mode: 0o600 });
    const bytes = await readFile(join(output, "tenant-data.json"));
    await writeFile(join(output, "TENANT_MIGRATION.json"), JSON.stringify({ ...bundle, dataSha256: digest(bytes) }, null, 2), { mode: 0o600 });
    console.log(`已导出 ${sceneRows.length} 个地区和 ${sceneRows.reduce((n,s)=>n+s.files.length,0)} 个文件`);
  } else {
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    const bytes = await readFile(join(input, "tenant-data.json"));
    if (manifest.format !== "dtv-tenant-migration" || manifest.version !== 1 || digest(bytes) !== manifest.dataSha256) throw new Error("迁移清单或数据校验失败");
    const bundle = JSON.parse(bytes);
    if (bundle.sourceTenant !== manifest.sourceTenant || !Array.isArray(bundle.scenes)) throw new Error("迁移数据与清单不匹配");
    const plan = [];
    for (const row of bundle.scenes) {
      const scene = safe(row.sceneId);
      const existing = await client.query("SELECT revision FROM scene_business WHERE tenant_id=$1 AND scene_id=$2", [tenant, scene]);
      const existingConfig = await client.query("SELECT 1 FROM platform_configuration WHERE tenant_id=$1 AND config_key=$2", [tenant, `scenario:${scene}`]);
      const conflicts = Boolean(existing.rowCount || existingConfig.rowCount);
      for (const file of row.files) {
        const content = await readFile(join(input, "scenes", scene, "files", file.id, "content"));
        const meta = JSON.parse(await readFile(join(input, "scenes", scene, "files", file.id, "meta.json"), "utf8"));
        if (digest(content) !== file.sha256 || content.length !== file.size || meta.id !== file.id || meta.size !== file.size) throw new Error(`文件校验失败: ${scene}/${file.id}`);
      }
      plan.push({ scene, business: !!row.business, configurations: row.configurations.length, files: row.files.length, conflict: conflicts });
    }
    if (command === "inspect") {
      console.log(JSON.stringify({ targetTenant: tenant, sourceTenant: manifest.sourceTenant, scenes: plan, canImport: plan.every((x) => !x.conflict) }, null, 2));
      process.exitCode = plan.some((x) => x.conflict) ? 3 : 0;
    } else {
      if (plan.some((x) => x.conflict)) throw new Error("目标租户存在同地区业务或场景配置，拒绝覆盖");
      const moved = [];
      const temporaryDir = `${filesRoot}.migration-${randomUUID()}`;
      try {
        for (const row of bundle.scenes) {
          const target = scopeDir(tenant, safe(row.sceneId));
          await mkdir(dirname(target), { recursive: true, mode: 0o700 });
          if (row.files.length && await stat(target).then(() => true, () => false)) throw new Error(`目标文件目录已存在: ${row.sceneId}`);
          const staged = join(temporaryDir, createHash("sha256").update(JSON.stringify([tenant,row.sceneId])).digest("hex"));
          await mkdir(dirname(staged), { recursive: true, mode: 0o700 });
          await cp(join(input, "scenes", row.sceneId, "files"), staged, { recursive: true });
          moved.push({ staged, target });
        }
        await client.query("BEGIN");
        for (const row of bundle.scenes) {
          const scene = safe(row.sceneId);
          if (row.business) {
            const data = JSON.stringify(row.business.data);
            await client.query("INSERT INTO scene_business(tenant_id,scene_id,revision,data) VALUES($1,$2,$3,$4::jsonb)", [tenant, scene, row.business.revision, data]);
            await client.query(`INSERT INTO scene_station(tenant_id,scene_id,station_id,name,station_type,longitude,latitude,elevation_m,data)
              SELECT $1,$2,item->>'id',item->>'name',COALESCE(item->>'type',''),(item->>'lon')::double precision,(item->>'lat')::double precision,COALESCE((item->>'elevationM')::double precision,0),item
              FROM jsonb_array_elements(COALESCE($3::jsonb->'stations','[]'::jsonb)) item`, [tenant, scene, data]);
            await client.query(`INSERT INTO scene_asset(tenant_id,scene_id,asset_id,name,kind,blob_id,file_name,size_bytes,station_id,data)
              SELECT $1,$2,item->>'id',item->>'name',item->>'kind',item->>'blobId',item->>'fileName',(item->>'size')::bigint,item->>'stationId',item
              FROM jsonb_array_elements(COALESCE($3::jsonb->'assets','[]'::jsonb)) item`, [tenant, scene, data]);
            await client.query(`INSERT INTO scene_bookmark(tenant_id,scene_id,bookmark_id,name,view,data)
              SELECT $1,$2,item->>'id',item->>'name',item->'view',item
              FROM jsonb_array_elements(COALESCE($3::jsonb->'bookmarks','[]'::jsonb)) item`, [tenant, scene, data]);
            await client.query(`INSERT INTO scene_cruise_plan(tenant_id,scene_id,plan_id,name,saved,data)
              SELECT $1,$2,item->>'id',item->>'name',COALESCE((item->>'saved')::boolean,false),item
              FROM jsonb_array_elements(COALESCE($3::jsonb->'plans','[]'::jsonb)) item`, [tenant, scene, data]);
            await client.query(`INSERT INTO scene_cruise_point(tenant_id,scene_id,plan_id,point_id,ordinal,name,longitude,latitude,height_m,model_id,bookmark_id,data)
              SELECT $1,$2,plan.value->>'id',point.value->>'id',point.ordinality::integer,point.value->>'name',(point.value->>'lon')::double precision,(point.value->>'lat')::double precision,(point.value->>'height')::double precision,point.value->>'modelId',point.value->>'bookmarkId',point.value
              FROM jsonb_array_elements(COALESCE($3::jsonb->'plans','[]'::jsonb)) AS plan(value)
              CROSS JOIN LATERAL jsonb_array_elements(COALESCE(plan.value->'points','[]'::jsonb)) WITH ORDINALITY AS point(value,ordinality)`, [tenant, scene, data]);
          }
          for (const config of row.configurations) await client.query("INSERT INTO platform_configuration(tenant_id,config_key,revision,data) VALUES($1,$2,$3,$4::jsonb)", [tenant, config.config_key, config.revision, JSON.stringify(config.data)]);
        }
        for (const item of moved) await rename(item.staged, item.target);
        await client.query("COMMIT");
        console.log(`已导入到目标租户 ${tenant}，地区数 ${plan.length}。账号、许可证和入库观测不在此迁移包内。`);
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        for (const item of moved) await import("node:fs/promises").then(({ rm }) => rm(item.target, { recursive: true, force: true }));
        throw error;
      } finally {
        await import("node:fs/promises").then(({ rm }) => rm(temporaryDir, { recursive: true, force: true }));
      }
    }
  }
} finally {
  await client.end().catch(() => {});
  await lock?.close().catch(() => {});
  await import("node:fs/promises").then(({ rm }) => rm(lockPath, { force: true }));
}
