import { describe, expect, it, vi } from "vitest";
import type { SceneConfig } from "@dtv/contracts";
import type { Viewer } from "cesium";
import { flyToSceneHome } from "../apps/web/src/map/sceneHomeCamera";

const baseScene = {
  id: "xian",
  name: "西安",
  shortName: "西安",
  regionCode: "610100",
  center: [108.94, 34.34] as [number, number],
  height: 120000,
  modules: ["station"],
  revision: "1",
  source: "mock" as const,
  enabledLayers: ["boundary"],
} satisfies SceneConfig;

describe("flyToSceneHome", () => {
  it("无行政边界时飞到配置中心", async () => {
    const setView = vi.fn();
    const requestRender = vi.fn();
    const viewer = {
      camera: { setView, flyTo: vi.fn() },
      scene: { requestRender },
    } as unknown as Viewer;
    await flyToSceneHome({
      viewer,
      scene: { ...baseScene, boundaryUrl: undefined },
      signal: new AbortController().signal,
      isDisposed: () => false,
      hasUserMovedCamera: () => false,
    });
    expect(setView).toHaveBeenCalledTimes(1);
    expect(requestRender).toHaveBeenCalledTimes(1);
  });
});
