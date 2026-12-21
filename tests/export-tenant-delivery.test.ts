import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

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
            data: { draft: null, published: { formatVersion: 1 }, history: [] },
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
    await expect(
      readFile(join(outDir, "scenario-packs", "xian.json"), "utf8"),
    ).resolves.toContain("formatVersion");
  });
});
