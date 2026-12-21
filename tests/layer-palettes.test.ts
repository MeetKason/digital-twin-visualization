import { describe, expect, it } from "vitest";
import {
  getLayerPalette,
  gridCellValueRange,
} from "../apps/web/src/map/layerPalettes";

describe("layerPalettes", () => {
  it("为已知气象图层返回固定色带", () => {
    expect(getLayerPalette("radar")[0]).toBe("#2775cb");
    expect(getLayerPalette("unknown-layer").length).toBeGreaterThan(0);
  });

  it("按图层类型给出格点归一化范围", () => {
    expect(gridCellValueRange("warning")).toBe(4);
    expect(gridCellValueRange("temperature")).toBe(100);
  });
});
