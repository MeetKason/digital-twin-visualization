import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ScenarioPackSchema } from "../packages/contracts/src/scenario";
import xian from "../scenarios/xian.json";

const repo = resolve(import.meta.dirname, "..");

describe("export-tenant-delivery", () => {
  it("从文件仓库导出指定租户的场景配置", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "dtv-export-data-"));
    const outDir = await mkdtemp(join(tmpdir(), "dtv-export-out-"));
    await mkdir(dataDir, { recursive: true });
    await writeFile(
      join(dataDir, "platform.json"),
      JSON.stringify({
        configurations: {
          '["customer-a","scenario:xian"]': {
            revision: 2,
            data: { draft: { formatVersion: 1, coreApi: 1, description: "未发布", scene: xian }, published: { formatVersion: 1, coreApi: 1, description: "已发布", scene: xian }, history: [] },
          },
          '["other","scenario:xian"]': {
            revision: 1,
            data: { draft: null, published: null, history: [] },
          },
        },
      }),
      "utf8",
    );
    execFileSync(
      process.execPath,
      [
        "scripts/export-tenant-delivery.mjs",
        "--tenant",
        "customer-a",
        "--data",
        dataDir,
        "--out",
        outDir,
      ],
      { cwd: repo, stdio: "pipe" },
    );
    const manifest = JSON.parse(
      await readFile(join(outDir, "DELIVERY_MANIFEST.json"), "utf8"),
    );
    expect(manifest.scenarioDocuments).toHaveLength(1);
    expect(manifest.scenarioDocuments[0].sceneId).toBe("xian");
    const pack = ScenarioPackSchema.parse(JSON.parse(
      await readFile(join(outDir, "scenario-packs", "xian.json"), "utf8"),
    ));
    expect(pack.description).toBe("已发布");
    expect(manifest.scenarioDocuments[0].path).toBe("scenario-packs/xian.json");
    const draftOut = await mkdtemp(join(tmpdir(), "dtv-export-draft-"));
    execFileSync(process.execPath, [
      "scripts/export-tenant-delivery.mjs", "--tenant", "customer-a",
      "--data", dataDir, "--out", draftOut, "--draft",
    ], { cwd: repo, stdio: "pipe" });
    expect(ScenarioPackSchema.parse(JSON.parse(await readFile(
      join(draftOut, "scenario-packs", "xian.json"), "utf8",
    ))).description).toBe("未发布");
    expect(() => execFileSync(process.execPath, [
      "scripts/export-tenant-delivery.mjs", "--tenant", "other",
      "--data", dataDir, "--out", outDir,
    ], { cwd: repo, stdio: "pipe" })).toThrow();
    expect(ScenarioPackSchema.parse(JSON.parse(await readFile(
      join(outDir, "scenario-packs", "xian.json"), "utf8",
    ))).description).toBe("已发布");
  });
  it("未发布场景明确跳过，损坏或跨场景配置拒绝交付", async () => {
    const dataDir = await mkdtemp(join(tmpdir(), "dtv-export-invalid-"));
    const run = async (published: unknown) => {
      const outDir = await mkdtemp(join(tmpdir(), "dtv-export-validation-"));
      await writeFile(join(dataDir, "platform.json"), JSON.stringify({
        configurations: { '["customer-a","scenario:xian"]': {
          revision: 1, data: { draft: null, published, history: [] },
        } },
      }));
      execFileSync(process.execPath, [
        "scripts/export-tenant-delivery.mjs", "--tenant", "customer-a",
        "--data", dataDir, "--out", outDir,
      ], { cwd: repo, stdio: "pipe" });
      return JSON.parse(await readFile(join(outDir, "DELIVERY_MANIFEST.json"), "utf8"));
    };
    const manifest = await run(null);
    expect(manifest.scenarioDocuments).toEqual([]);
    expect(manifest.skipped[0].reason).toContain("尚未发布");
    await expect(run({ formatVersion: 1 })).rejects.toThrow();
    await expect(run({ formatVersion: 1, coreApi: 1, scene: { ...xian, id: "taiyuan" } })).rejects.toThrow();
  });

});
