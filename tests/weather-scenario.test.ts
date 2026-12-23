import { describe, expect, it } from "vitest";
import { buildWeatherDemoPlan } from "../apps/web/src/weatherScenario";

describe("weather demo scenarios", () => {
  const center: [number, number] = [108.94, 34.34];

  it("creates deterministic mock zones and effects for all weather topics", () => {
    const scenarios = ["rainstorm", "convection", "cold-snow", "flash-flood"] as const;
    const plans = scenarios.map((scenario) => buildWeatherDemoPlan(scenario, center));

    expect(plans.map((plan) => plan.source)).toEqual(["mock", "mock", "mock", "mock"]);
    expect(plans.map((plan) => plan.effect)).toEqual(["rain", "rain", "snow", "fog"]);
    expect(plans.every((plan) => plan.features.length >= 5 && plan.legend.length >= 3)).toBe(true);
    expect(plans[0].features.some((feature) => feature.label.includes("积水"))).toBe(true);
    expect(plans[1].features.some((feature) => feature.kind === "bolt")).toBe(true);
    expect(plans[2].features.some((feature) => feature.kind === "line")).toBe(true);
    expect(plans[3].features.some((feature) => feature.label.includes("沟道"))).toBe(true);
    expect(buildWeatherDemoPlan("rainstorm", center)).toEqual(plans[0]);
  });

  it("places each mock feature near the configured scene and keeps valid coordinates", () => {
    const plan = buildWeatherDemoPlan("flash-flood", center);
    for (const feature of plan.features) {
      expect(feature.coordinates.length).toBeGreaterThan(0);
      for (const [lon, lat] of feature.coordinates) {
        expect(Math.abs(lon - center[0])).toBeLessThan(0.06);
        expect(Math.abs(lat - center[1])).toBeLessThan(0.05);
      }
    }
  });
});
