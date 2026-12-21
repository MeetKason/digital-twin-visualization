import { Cartographic, type Viewer } from "cesium";

/** 基于当前地形采样与线路抬升高度，计算巡航/线路可视化高度。 */
export function routeAltitudeMeters(
  viewer: Viewer,
  lon: number,
  lat: number,
  fallback: number,
  routeHeightM: number,
): number {
  const terrain = viewer.scene.globe.getHeight(Cartographic.fromDegrees(lon, lat));
  const ground =
    terrain !== undefined && Number.isFinite(terrain) ? terrain : fallback;
  return Math.max(fallback, ground) + routeHeightM;
}
