import {
  Cartesian3,
  Math as CesiumMath,
  Rectangle,
  type Viewer,
} from "cesium";
import type { SceneConfig } from "@dtv/contracts";
import { parseAdministrativeBoundary } from "../administrativeBoundary";

export interface SceneHomeCameraOptions {
  viewer: Viewer;
  scene: SceneConfig;
  signal: AbortSignal;
  isDisposed: () => boolean;
  hasUserMovedCamera: () => boolean;
}

/** 按场景边界或配置中心定位首屏相机，不覆盖用户已开始的交互。 */
export async function flyToSceneHome({
  viewer: v,
  scene,
  signal,
  isDisposed,
  hasUserMovedCamera,
}: SceneHomeCameraOptions): Promise<void> {
  const fallback = () =>
    v.camera.flyTo({
      destination: Cartesian3.fromDegrees(...scene.center, scene.height),
      orientation: {
        heading: 0,
        pitch: CesiumMath.toRadians(-90),
        roll: 0,
      },
      duration: 0.7,
    });
  if (!scene.boundaryUrl) {
    fallback();
    return;
  }
  try {
    const response = await fetch(scene.boundaryUrl, { signal });
    if (!response.ok) throw new Error("场景边界读取失败");
    const boundaries = parseAdministrativeBoundary(await response.json());
    const coordinates = boundaries.flatMap((boundary) => boundary.coordinates);
    let west = 180,
      east = -180,
      south = 90,
      north = -90;
    for (let index = 0; index < coordinates.length; index += 2) {
      west = Math.min(west, coordinates[index]);
      east = Math.max(east, coordinates[index]);
      south = Math.min(south, coordinates[index + 1]);
      north = Math.max(north, coordinates[index + 1]);
    }
    if (west >= east || south >= north) throw new Error("场景边界范围无效");
    if (isDisposed() || hasUserMovedCamera() || signal.aborted) return;
    const longitudePadding = (east - west) * 0.35;
    const latitudePadding = (north - south) * 0.35;
    v.camera.flyTo({
      destination: Rectangle.fromDegrees(
        west - longitudePadding,
        south - latitudePadding,
        east + longitudePadding,
        north + latitudePadding,
      ),
      orientation: {
        heading: 0,
        pitch: CesiumMath.toRadians(-90),
        roll: 0,
      },
      duration: 0.8,
    });
  } catch {
    if (!isDisposed() && !hasUserMovedCamera() && !signal.aborted) fallback();
  }
}
