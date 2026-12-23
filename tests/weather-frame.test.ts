import { expect, test } from "vitest";
import { currentWeatherFrame } from "../apps/web/src/business/weatherFrame";
import type { DataFrame } from "@dtv/contracts";
const frame = (observedAt: string): DataFrame => ({
  observedAt, storage: "ingested", source: "mock", unit: "mm",
  crs: "EPSG:4326", observations: [],
});
test("选中时次缺测时不使用较早成功帧，补数后使用新帧", () => {
  const earlier = frame("2026-11-07T11:00:00+08:00");
  const current = frame("2026-11-07T12:00:00+08:00");
  expect(currentWeatherFrame([earlier], current.observedAt)).toBeUndefined();
  expect(currentWeatherFrame([current, earlier], current.observedAt)).toBe(current);
  expect(currentWeatherFrame([current], "2026-11-07T04:00:00Z")).toBe(current);
  expect(currentWeatherFrame([earlier], "")).toBeUndefined();
});
