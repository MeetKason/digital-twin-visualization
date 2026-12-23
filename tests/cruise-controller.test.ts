import { describe, expect, it } from "vitest";
import type { CruisePoint } from "@dtv/contracts";
import {
  cruiseSeekPhase,
  cruiseSeekPosition,
  cruiseSegmentDuration,
  cruiseTransitionDuration,
} from "../apps/web/src/map/cruiseController";

const basePoint = (overrides: Partial<CruisePoint> = {}): CruisePoint => ({
  id: "p1",
  name: "点位",
  lon: 108.94,
  lat: 34.34,
  height: 500,
  duration: 8,
  transition: 3,
  direction: 1,
  loops: 1,
  radius: 2000,
  pitch: -30,
  ...overrides,
});

describe("cruiseController helpers", () => {
  it("关闭环绕时使用极短 orbit 时长，避免进度条卡住", () => {
    const point = basePoint({ orbitEnabled: false, duration: 20 });
    expect(cruiseSegmentDuration("orbit", point, 5)).toBe(0.001);
    expect(cruiseSegmentDuration("transition", point, 5)).toBe(5);
  });

  it("按路径距离与速度计算转场时间，并尊重最短转场设置", () => {
    const points = [
      basePoint({ id: "a", lon: 108, lat: 34 }),
      basePoint({ id: "b", lon: 108.01, lat: 34, transition: 10 }),
    ];
    const seconds = cruiseTransitionDuration(points, 1, 100);
    expect(seconds).toBeGreaterThanOrEqual(10);
  });

  it("拖动进度时，未开启环绕的节点从转场阶段开始", () => {
    expect(cruiseSeekPhase(basePoint({ orbitEnabled: false }))).toBe(
      "transition",
    );
    expect(cruiseSeekPhase(basePoint({ orbitEnabled: true }))).toBe("orbit");
  });

  it("保留拖动到的节点内进度，并限制在路径边界", () => {
    expect(cruiseSeekPosition(1.35, 4).index).toBe(1);
    expect(cruiseSeekPosition(1.35, 4).fraction).toBeCloseTo(0.35);
    expect(cruiseSeekPosition(-3, 4)).toEqual({ index: 0, fraction: 0 });
    expect(cruiseSeekPosition(99, 4)).toEqual({ index: 3, fraction: 0 });
  });
});
