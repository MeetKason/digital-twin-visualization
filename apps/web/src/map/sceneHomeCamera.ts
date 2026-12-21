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
  /** 首屏默认瞬间定位，避免进入地图时的绕球飞行动画。 */
  animate?: boolean;
}

/** 按场景边界或配置中心定位首屏相机，不覆盖用户已开始的交互。 */
export async function flyToSceneHome({
  viewer: v,
  scene,
  signal,
  isDisposed,
  hasUserMovedCamera,
  animate = false,
}: SceneHomeCameraOptions): Promise<void> {
  const fallback = () => {
    const destination = Cartesian3.fromDegrees(...scene.center, scene.height);
    const orientation = {
      heading: 0,
      pitch: CesiumMath.toRadians(-90),
      roll: 0,
    };
    if (animate) {
      v.camera.flyTo({ destination, orientation, duration: 0.7 });
      return;
    }
    v.camera.setView({ destination, orientation });
    v.scene.requestRender();
  };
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
    const destination = Rectangle.fromDegrees(
      west - longitudePadding,
      south - latitudePadding,
      east + longitudePadding,
      north + latitudePadding,
    );
    const orientation = {
      heading: 0,
      pitch: CesiumMath.toRadians(-90),
      roll: 0,
    };
    if (animate) {
      v.camera.flyTo({ destination, orientation, duration: 0.8 });
      return;
    }
    v.camera.setView({ destination, orientation });
    v.scene.requestRender();
  } catch {
    if (!isDisposed() && !hasUserMovedCamera() && !signal.aborted) fallback();
  }
}
