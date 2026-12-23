import {
  Cartesian2,
  Cartesian3,
  CallbackProperty,
  Color,
  ColorMaterialProperty,
  EntityCollection,
  HeightReference,
  LabelStyle,
  PolylineArrowMaterialProperty,
  PolylineGlowMaterialProperty,
  Scene,
  VerticalOrigin,
} from "cesium";
import type { WeatherDemoPlan } from "../weatherScenario";

/** Renders the scenario descriptors into the existing map scene, without creating a Viewer. */
export function createWeatherScenarioOverlay(
  entities: EntityCollection,
  scene: Scene,
  plan: WeatherDemoPlan,
  phaseOffsetMs = 0,
): () => void {
  const startedAt = performance.now() + phaseOffsetMs;
  for (const [index, feature] of plan.features.entries()) {
    const color = Color.fromCssColorString(feature.color);
    const positions = Cartesian3.fromDegreesArray(feature.coordinates.flat());
    if (feature.kind === "area") {
      const center = feature.coordinates.reduce(
        (sum, point) => [sum[0] + point[0] / feature.coordinates.length, sum[1] + point[1] / feature.coordinates.length] as [number, number],
        [0, 0] as [number, number],
      );
      entities.add({
        id: feature.id,
        polygon: {
          hierarchy: positions,
          heightReference: HeightReference.CLAMP_TO_GROUND,
          extrudedHeightReference: HeightReference.RELATIVE_TO_GROUND,
          extrudedHeight: feature.heightM ?? 12,
          material: color.withAlpha(0.27),
          outline: true,
          outlineColor: color.withAlpha(0.92),
        },
        position: Cartesian3.fromDegrees(center[0], center[1]),
        label: {
          text: feature.label,
          font: "12px sans-serif",
          fillColor: Color.WHITE,
          outlineColor: Color.fromCssColorString("#17324d"),
          outlineWidth: 3,
          style: LabelStyle.FILL_AND_OUTLINE,
          showBackground: true,
          backgroundColor: color.withAlpha(0.82),
          pixelOffset: new Cartesian2(0, -10),
          verticalOrigin: VerticalOrigin.CENTER,
          heightReference: HeightReference.CLAMP_TO_GROUND,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
    } else if (feature.kind === "pulse") {
      const radius = feature.radiusM ?? 500;
      const scale = () => 0.84 + ((Math.sin((performance.now() - startedAt) / 500 + index) + 1) / 2) * 0.24;
      entities.add({
        id: feature.id,
        position: positions[0],
        ellipse: {
          semiMajorAxis: new CallbackProperty(() => radius * scale(), false),
          semiMinorAxis: new CallbackProperty(() => radius * scale() * 0.78, false),
          heightReference: HeightReference.CLAMP_TO_GROUND,
          material: new ColorMaterialProperty(new CallbackProperty(() => color.withAlpha(0.12 + ((Math.sin((performance.now() - startedAt) / 500 + index) + 1) / 2) * 0.11), false)),
          outline: true,
          outlineColor: color.withAlpha(0.9),
          outlineWidth: 2,
        },
        label: {
          text: feature.label,
          font: "12px sans-serif",
          fillColor: Color.WHITE,
          outlineColor: Color.fromCssColorString("#17324d"),
          outlineWidth: 3,
          style: LabelStyle.FILL_AND_OUTLINE,
          showBackground: true,
          backgroundColor: color.withAlpha(0.82),
          pixelOffset: new Cartesian2(0, -15),
          verticalOrigin: VerticalOrigin.BOTTOM,
          heightReference: HeightReference.CLAMP_TO_GROUND,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
    } else if (feature.kind === "line" || feature.kind === "bolt") {
      entities.add({
        id: feature.id,
        polyline: {
          positions,
          clampToGround: true,
          width: feature.width ?? 4,
          material: feature.kind === "bolt"
            ? new ColorMaterialProperty(new CallbackProperty(() => color.withAlpha((Math.sin((performance.now() + phaseOffsetMs + index * 730) / 280) + 1) > 1.2 ? 0.98 : 0.12), false))
            : feature.label.includes("方向")
              ? new PolylineArrowMaterialProperty(color.withAlpha(0.94))
              : new PolylineGlowMaterialProperty({ glowPower: 0.2, color: color.withAlpha(0.9) }),
        },
      });
      if (feature.kind === "line") {
        const midpoint = feature.coordinates[Math.floor(feature.coordinates.length / 2)];
        entities.add({
          id: `${feature.id}-label`,
          position: Cartesian3.fromDegrees(midpoint[0], midpoint[1]),
          label: {
            text: feature.label,
            font: "12px sans-serif",
            fillColor: Color.WHITE,
            outlineColor: Color.fromCssColorString("#17324d"),
            outlineWidth: 3,
            style: LabelStyle.FILL_AND_OUTLINE,
            showBackground: true,
            backgroundColor: color.withAlpha(0.82),
            pixelOffset: new Cartesian2(0, -12),
            verticalOrigin: VerticalOrigin.BOTTOM,
            heightReference: HeightReference.CLAMP_TO_GROUND,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
        });
      }
    } else {
      entities.add({
        id: feature.id,
        position: positions[0],
        point: {
          pixelSize: 12,
          color,
          outlineColor: Color.WHITE,
          outlineWidth: 2,
          heightReference: HeightReference.CLAMP_TO_GROUND,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: feature.label,
          font: "12px sans-serif",
          fillColor: Color.WHITE,
          outlineColor: Color.fromCssColorString("#17324d"),
          outlineWidth: 3,
          style: LabelStyle.FILL_AND_OUTLINE,
          showBackground: true,
          backgroundColor: color.withAlpha(0.82),
          pixelOffset: new Cartesian2(0, -20),
          verticalOrigin: VerticalOrigin.BOTTOM,
          heightReference: HeightReference.CLAMP_TO_GROUND,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      });
    }
  }

  let frame = 0;
  let lastRender = 0;
  let disposed = false;
  const animate = (now: number) => {
    if (disposed) return;
    frame = requestAnimationFrame(animate);
    if (now - lastRender >= 50) {
      lastRender = now;
      scene.requestRender();
    }
  };
  frame = requestAnimationFrame(animate);
  scene.requestRender();
  return () => {
    disposed = true;
    cancelAnimationFrame(frame);
    entities.removeAll();
    scene.requestRender();
  };
}
