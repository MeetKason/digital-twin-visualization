import { describe, it, expect } from "vitest";
import {
  parseCoordinate,
  distanceMeters,
  areaMeters,
  parseStationCsv,
  saveStation,
  movePoint,
  validatePlan,
  parseCruisePlanFile,
  parseBusinessData,
} from "../packages/contracts/src/business";
describe("地图工具", () => {
  it("校验经纬度且空值不可转成0", () => {
    expect(parseCoordinate("108.94", "34.34")).toEqual([108.94, 34.34]);
    expect(() => parseCoordinate("", "34")).toThrow();
    expect(() => parseCoordinate("181", "34")).toThrow();
  });
  it("距离与面积有地理意义且面积不依赖顶点方向", () => {
    expect(
      distanceMeters([
        [0, 0],
        [1, 0],
      ]),
    ).toBeCloseTo(111195, -1);
    const points: [number, number][] = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ];
    expect(areaMeters(points)).toBeGreaterThan(1.2e10);
    expect(areaMeters([...points].reverse())).toBeCloseTo(
      areaMeters(points),
      0,
    );
  });
});
describe("点位与方案", () => {
  const station = {
    id: "A",
    name: "站点A",
    sceneId: "xian",
    lon: 108,
    lat: 34,
    elevationM: 400,
    source: "mock" as const,
    type: "国家有人站",
  };
  it("编码唯一、坐标范围有效、编辑不新增重复对象", () => {
    expect(() =>
      saveStation([station], { ...station, id: "B", lon: 999 }),
    ).toThrow();
    expect(() => saveStation([station], station)).toThrow("编码");
    expect(
      saveStation([station], { ...station, name: "更新" }, "A"),
    ).toHaveLength(1);
  });
  it("CSV 支持引号，重复默认跳过，错误行逐条报告", () => {
    const r = parseStationCsv(
      '站点编码,名称,经度,纬度\nA,已有,108,34\nB,"测试,站",109,35\nC,错误,999,35',
      [station],
      "xian",
    );
    expect(r.imported[0].name).toBe("测试,站");
    expect(r.skipped).toBe(1);
    expect(r.errors[0].line).toBe(4);
  });
  it("按站点类型模板读取扩展字段并报告缺失值", () => {
    const result = parseStationCsv(
      "站点编码,名称,经度,纬度,高程,类型,维护单位\nB,测试,109,35,400,雷达站,市气象局\nC,缺失,109,35,400,雷达站,",
      [],
      "xian",
      [{ id: "radar", name: "雷达站", fields: [{ key: "owner", name: "维护单位", required: true }] }],
    );
    expect(result.imported[0].attributes?.owner).toBe("市气象局");
    expect(result.errors).toEqual([{ line: 3, message: "维护单位不能为空" }]);
  });
  it("CSV 自定义字段按字典读取且多类型字段并存", () => {
    const result = parseStationCsv(
      "站点编码,名称,经度,纬度,高程,类型,维护单位,供电方式\nA,甲,108,34,1,雷达站,市局,市电\nB,乙,109,35,2,水文站,省局,太阳能",
      [], "xian", [
        { id: "r", name: "雷达站", fields: [{ key: "owner", name: "维护单位", required: true }, { key: "power", name: "供电方式", required: false }] },
        { id: "h", name: "水文站", fields: [{ key: "owner", name: "维护单位", required: true }] },
      ],
    );
    expect(result.imported[0].attributes).toEqual({ owner: "市局", power: "市电" });
    expect(result.imported[1].attributes).toEqual({ owner: "省局" });
  });

  it("自定义类型字段按定义校验唯一性、引用和必填值", () => {
    const data = {
      version: 1 as const,
      stations: [{ ...station, type: "自定义站", attributes: { owner: "市气象局" } }],
      bookmarks: [], assets: [], plans: [], users: [],
      stationTypes: [{ id: "custom", name: "自定义站", fields: [{ key: "owner", name: "维护单位", required: true }] }],
    };
    expect(parseBusinessData(data, "xian").stations[0].attributes?.owner).toBe("市气象局");
    expect(() => parseBusinessData({ ...data, stations: [{ ...data.stations[0], attributes: {} }] }, "xian")).toThrow("必填字段");
    expect(() => parseBusinessData({ ...data, stations: [{ ...data.stations[0], attributes: { owner: "A", ghost: "B" } }] }, "xian")).toThrow("未定义扩展字段");
    expect(() => parseBusinessData({ ...data, stationTypes: [...data.stationTypes, { ...data.stationTypes[0], id: "dup" }] }, "xian")).toThrow("名称重复");
  });
  it("两个方案的节点排序互不影响，空方案禁止保存/播放", () => {
    const a = [{ id: "1" }, { id: "2" }],
      b = [...a];
    expect(movePoint(a, 0, 1).map((x) => x.id)).toEqual(["2", "1"]);
    expect(b.map((x) => x.id)).toEqual(["1", "2"]);
    expect(() => validatePlan({ name: "", points: [] })).toThrow();
  });
  it("巡航方案文件校验地区和点位参数", () => {
    const plan = { id: "route", name: "演示路线", saved: true, points: [{
      id: "point", name: "节点", lon: 108.9, lat: 34.3, height: 400,
      duration: 10, transition: 2, direction: 1, loops: 1, radius: 2000,
      pitch: -20, orbitEnabled: false,
    }] };
    const file = { format: "dtv-cruise-plan", version: 1, sceneId: "xian", plan };
    expect(parseCruisePlanFile(file, "xian").points[0].name).toBe("节点");
    expect(parseCruisePlanFile({ ...file, plan: { ...plan, points: [{ ...plan.points[0], duration: 0, orbitEnabled: false }] } }, "xian").points[0].duration).toBe(0);
    expect(() => parseCruisePlanFile({ ...file, plan: { ...plan, points: [{ ...plan.points[0], duration: 0, orbitEnabled: true }] } }, "xian")).toThrow("开启环绕时长至少为0.1秒");
    expect(() => parseCruisePlanFile(file, "taiyuan")).toThrow("地区");
    expect(() => parseCruisePlanFile({ ...file, plan: { ...plan, points: [{ ...plan.points[0], lon: 999 }] } }, "xian")).toThrow();
    expect(() => parseCruisePlanFile({ ...file, plan: { ...plan, points: [{ ...plan.points[0], loops: 1.5 }] } }, "xian")).toThrow();
    expect(() => parseCruisePlanFile({ ...file, plan: { ...plan, points: [{ ...plan.points[0], angle: 361 }] } }, "xian")).toThrow();
  });
});

it("损坏或跨地区的持久化资料不能进入页面状态", async () => {
  const { parseBusinessData } = await import(
    "../packages/contracts/src/business"
  );
  expect(
    parseBusinessData(
      {
        version: 1,
        stations: [],
        plans: [],
        assets: [],
        bookmarks: [],
        users: [],
      },
      "xian",
    ).version,
  ).toBe(1);
  expect(() =>
    parseBusinessData(
      {
        version: 1,
        stations: [{ name: {} }],
        plans: [],
        assets: [],
        bookmarks: [],
        users: [],
      },
      "xian",
    ),
  ).toThrow();
  expect(() =>
    parseBusinessData(
      {
        version: 1,
        stations: [
          {
            id: "A",
            name: "跨区",
            sceneId: "taiyuan",
            lon: 112,
            lat: 37,
            elevationM: 0,
            type: "国家有人站",
            source: "mock",
          },
        ],
        plans: [],
        assets: [],
        bookmarks: [],
        users: [],
      },
      "xian",
    ),
  ).toThrow();
});
it("CSV 导出防止公式解释且保留引号", async () => {
  const { csvCell } = await import("../packages/contracts/src/business");
  expect(csvCell("=1+1")).toBe('"\'=1+1"');
  expect(csvCell('测试"站')).toBe('"测试""站"');
});

it("业务契约拒绝重复编码和不存在的模型引用", async () => {
  const { parseBusinessData } = await import(
    "../packages/contracts/src/business"
  );
  const station = {
    id: "A",
    name: "A",
    sceneId: "xian",
    lon: 108,
    lat: 34,
    elevationM: 1,
    type: "国家有人站",
    source: "mock",
  };
  const state = {
    version: 1,
    stations: [station],
    plans: [],
    assets: [],
    bookmarks: [],
    users: [],
  };
  expect(parseBusinessData(state, "xian").stations).toHaveLength(1);
  expect(() =>
    parseBusinessData(
      { ...state, stations: [station, { ...station }] },
      "xian",
    ),
  ).toThrow("重复");
  expect(() =>
    parseBusinessData(
      { ...state, stations: [{ ...station, modelId: "missing" }] },
      "xian",
    ),
  ).toThrow("模型");
});
