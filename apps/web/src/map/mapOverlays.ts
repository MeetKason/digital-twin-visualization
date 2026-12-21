import {
  Cartesian2,
  Cartesian3,
  Color,
  HeightReference,
  VerticalOrigin,
  CustomDataSource,
  type Entity,
  type Viewer,
} from "cesium";
import type { CruisePoint } from "@dtv/contracts";
import { routeAltitudeMeters } from "./routeGeometry";

export interface DeviceAlertPayload {
  name: string;
  lon: number;
  lat: number;
  alert: string | null;
}

export function createDeviceAlertController(viewer: Viewer) {
  let deviceAlertEntity: Entity | undefined;
  return {
    show(device: DeviceAlertPayload) {
      if (viewer.isDestroyed()) return;
      if (deviceAlertEntity) viewer.entities.remove(deviceAlertEntity);
      deviceAlertEntity = viewer.entities.add({
        position: Cartesian3.fromDegrees(device.lon, device.lat),
        point: {
          pixelSize: 15,
          color: device.alert ? Color.ORANGE : Color.CYAN,
          outlineColor: Color.WHITE,
          outlineWidth: 2,
          heightReference: HeightReference.CLAMP_TO_GROUND,
        },
        label: {
          text: `${device.name}\n${device.alert ?? "Mock 设备"}`,
          font: "15px sans-serif",
          fillColor: Color.WHITE,
          showBackground: true,
          pixelOffset: new Cartesian2(0, -28),
          verticalOrigin: VerticalOrigin.BOTTOM,
        },
      });
      viewer.scene.requestRender();
    },
    clear() {
      if (viewer.isDestroyed() || !deviceAlertEntity) return;
      viewer.entities.remove(deviceAlertEntity);
      deviceAlertEntity = undefined;
      viewer.scene.requestRender();
    },
  };
}

export function attachCruisePathOverlay(
  viewer: Viewer,
  points: CruisePoint[],
  routeHeightM = 500,
): () => void {
  const source = new CustomDataSource("cruise-path");
  const routeAltitude = (lon: number, lat: number, fallback: number) =>
    routeAltitudeMeters(viewer, lon, lat, fallback, routeHeightM);
  if (points.length > 1) {
    source.entities.add({
      polyline: {
        positions: Cartesian3.fromDegreesArrayHeights(
          points.flatMap((point, index) => {
            const previous = points[index - 1];
            if (!previous)
              return [
                point.lon,
                point.lat,
                routeAltitude(point.lon, point.lat, point.height) + 30,
              ];
            return Array.from({ length: 12 }, (_, step) => {
              const fraction = (step + 1) / 12;
              const lon = previous.lon + (point.lon - previous.lon) * fraction;
              const lat = previous.lat + (point.lat - previous.lat) * fraction;
              const base =
                previous.height + (point.height - previous.height) * fraction;
              return [lon, lat, routeAltitude(lon, lat, base) + 30];
            }).flat();
          }),
        ),
        width: 4,
        material: Color.CYAN,
        depthFailMaterial: Color.WHITE,
      },
    });
  }
  points.forEach((point, index) =>
    source.entities.add({
      position: Cartesian3.fromDegrees(
        point.lon,
        point.lat,
        routeAltitude(point.lon, point.lat, point.height) + 40,
      ),
      point: {
        pixelSize: 15,
        color: Color.fromCssColorString("#1263c4"),
        outlineColor: Color.WHITE,
        outlineWidth: 3,
        disableDepthTestDistance: Infinity,
      },
      label: {
        text: `${index + 1} ${point.name}`,
        font: "14px sans-serif",
        fillColor: Color.WHITE,
        showBackground: true,
        pixelOffset: new Cartesian2(0, -28),
        disableDepthTestDistance: Infinity,
      },
    }),
  );
  let cancelled = false;
  void viewer.dataSources.add(source).then(() => {
    if (!viewer.isDestroyed()) {
      if (cancelled) viewer.dataSources.remove(source, true);
      viewer.scene.requestRender();
    }
  });
  return () => {
    cancelled = true;
    if (!viewer.isDestroyed()) viewer.dataSources.remove(source, true);
  };
}
