import type { DataFrame } from "@dtv/contracts";

/** 当前值必须对应选中的时次，窗口内的旧帧仅用于统计。 */
export function currentWeatherFrame(frames: DataFrame[], time: string) {
  const selected = Date.parse(time);
  return Number.isFinite(selected)
    ? frames.find((frame) => Date.parse(frame.observedAt) === selected)
    : undefined;
}
