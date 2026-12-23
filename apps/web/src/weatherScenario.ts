import type { Coordinate, MockWeatherTopic } from "@dtv/contracts";

export interface WeatherDemoFeature {
  id: string;
  kind: "area" | "pulse" | "line" | "bolt" | "site";
  coordinates: Coordinate[];
  color: string;
  label: string;
  heightM?: number;
  radiusM?: number;
  width?: number;
}

export interface WeatherDemoPlan {
  source: "mock";
  topic: MockWeatherTopic;
  title: string;
  effect: "rain" | "snow" | "fog";
  legend: Array<{ color: string; label: string }>;
  features: WeatherDemoFeature[];
}

const meters = (center: Coordinate, east: number, north: number): Coordinate => {
  const longitudeScale = Math.max(0.15, Math.cos((center[1] * Math.PI) / 180));
  return [center[0] + east / (111_320 * longitudeScale), center[1] + north / 110_540];
};

const polygon = (center: Coordinate, points: Array<[number, number]>) =>
  points.map(([east, north]) => meters(center, east, north));

/** Deterministic demo geometry; values and extents are illustrative, never observations. */
export function buildWeatherDemoPlan(
  topic: MockWeatherTopic,
  center: Coordinate,
): WeatherDemoPlan {
  const features: WeatherDemoFeature[] = [];
  const add = (feature: Omit<WeatherDemoFeature, "id">) =>
    features.push({ ...feature, id: `${topic}-${features.length + 1}` });

  if (topic === "rainstorm") {
    add({ kind: "area", color: "#3156df", label: "强降雨带 · Mock", heightM: 8, coordinates: polygon(center, [[-2600, 1700], [-800, 2100], [700, 1500], [2600, 1800], [2400, 2900], [200, 2700], [-1200, 3200], [-2700, 2700]]) });
    add({ kind: "area", color: "#f59e0b", label: "中风险积水区 · Mock", heightM: 18, coordinates: polygon(center, [[-1700, -300], [-1000, -900], [-200, -700], [250, -150], [-350, 450], [-1250, 380]]) });
    add({ kind: "area", color: "#ef4444", label: "深积水示意区 · Mock", heightM: 32, coordinates: polygon(center, [[500, -900], [1500, -1050], [1950, -250], [1450, 450], [600, 250], [300, -250]]) });
    add({ kind: "pulse", color: "#60a5fa", label: "积水水位变化", radiusM: 640, coordinates: [meters(center, -450, -220)] });
    add({ kind: "pulse", color: "#fb7185", label: "重点积水点", radiusM: 360, coordinates: [meters(center, 1100, -320)] });
    return { source: "mock", topic, title: "城市积水与降雨影响", effect: "rain", legend: [{ color: "#3156df", label: "强降雨带" }, { color: "#f59e0b", label: "中风险积水" }, { color: "#ef4444", label: "深积水示意" }], features };
  }

  if (topic === "convection") {
    add({ kind: "pulse", color: "#c026d3", label: "强回波核心 · Mock", radiusM: 2600, coordinates: [meters(center, 300, 650)] });
    add({ kind: "pulse", color: "#f97316", label: "短时强降水 · Mock", radiusM: 1200, coordinates: [meters(center, 480, 520)] });
    add({ kind: "line", color: "#a855f7", label: "风暴移动方向", width: 5, coordinates: [meters(center, -3600, 1900), meters(center, -1800, 1450), meters(center, 0, 900), meters(center, 1800, 500)] });
    add({ kind: "bolt", color: "#fef08a", label: "模拟闪电", width: 5, coordinates: [meters(center, 1300, 900), meters(center, 1120, 650), meters(center, 1370, 460), meters(center, 1190, 180), meters(center, 1510, 300)] });
    add({ kind: "bolt", color: "#f8fafc", label: "模拟闪电", width: 3, coordinates: [meters(center, -900, 1600), meters(center, -1080, 1360), meters(center, -820, 1210), meters(center, -1040, 920)] });
    return { source: "mock", topic, title: "雷达回波与风暴单体", effect: "rain", legend: [{ color: "#c026d3", label: "强回波核心" }, { color: "#f97316", label: "短时强降水" }, { color: "#fef08a", label: "模拟闪电" }], features };
  }

  if (topic === "cold-snow") {
    add({ kind: "line", color: "#60a5fa", label: "道路低温结冰 · Mock", width: 9, coordinates: [meters(center, -2600, -1300), meters(center, -1400, -900), meters(center, -200, -1050), meters(center, 1100, -650), meters(center, 2600, -700)] });
    add({ kind: "line", color: "#a78bfa", label: "桥面结冰关注 · Mock", width: 7, coordinates: [meters(center, -800, -2500), meters(center, -420, -1400), meters(center, -200, -1050), meters(center, 250, 250), meters(center, 700, 1800)] });
    add({ kind: "pulse", color: "#38bdf8", label: "低温中心 · −6.8 °C Mock", radiusM: 1050, coordinates: [meters(center, 300, 400)] });
    add({ kind: "site", color: "#38bdf8", label: "站点 A · −6.8 °C Mock", coordinates: [meters(center, -1300, -750)] });
    add({ kind: "site", color: "#a78bfa", label: "桥面 B · 结冰风险 Mock", coordinates: [meters(center, 400, -1040)] });
    add({ kind: "site", color: "#60a5fa", label: "站点 C · −4.2 °C Mock", coordinates: [meters(center, 1600, 950)] });
    return { source: "mock", topic, title: "低温与道路结冰模拟", effect: "snow", legend: [{ color: "#38bdf8", label: "低温区" }, { color: "#60a5fa", label: "结冰关注道路" }, { color: "#a78bfa", label: "桥面重点关注" }], features };
  }

  add({ kind: "area", color: "#f97316", label: "山洪高风险区 · Mock", heightM: 34, coordinates: polygon(center, [[-2700, 2500], [-1900, 1850], [-1050, 1950], [-400, 1050], [500, 1150], [900, 2250], [250, 3150], [-1400, 3400]]) });
  add({ kind: "area", color: "#ef4444", label: "地质灾害重点区 · Mock", heightM: 44, coordinates: polygon(center, [[900, -300], [1800, -900], [2800, -550], [3000, 550], [2150, 1050], [1200, 720]]) });
  add({ kind: "line", color: "#38bdf8", label: "山洪沟道与汇流方向 · Mock", width: 8, coordinates: [meters(center, -2300, 2900), meters(center, -1650, 2100), meters(center, -1100, 1200), meters(center, -350, 350), meters(center, 500, -750), meters(center, 1700, -1750)] });
  add({ kind: "site", color: "#ef4444", label: "雨量站 · 预警阈值示意", coordinates: [meters(center, -1700, 2650)] });
  add({ kind: "site", color: "#f97316", label: "沟口监测点 · Mock", coordinates: [meters(center, -150, 180)] });
  add({ kind: "pulse", color: "#fb7185", label: "滑坡风险点 · Mock", radiusM: 500, coordinates: [meters(center, 2200, 160)] });
  return { source: "mock", topic, title: "山洪沟道与地质风险区", effect: "fog", legend: [{ color: "#f97316", label: "山洪高风险区" }, { color: "#ef4444", label: "地质灾害重点区" }, { color: "#38bdf8", label: "沟道汇流方向" }], features };
}
