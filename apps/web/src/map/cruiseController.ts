import {
  Math as CesiumMath,
  HeadingPitchRange,
  Matrix4,
  Cartesian3,
  type Viewer,
} from "cesium";
import { distanceMeters, type CruisePoint } from "@dtv/contracts";
import type { CruiseController, CruiseProgress } from "@dtv/sdk";
import { routeAltitudeMeters } from "./routeGeometry";

export type CruisePhase = "transition" | "orbit";

/** 单个巡航阶段的计划时长（秒），与 MapView 播放逻辑保持一致。 */
export function cruiseSegmentDuration(
  phase: CruisePhase,
  point: CruisePoint,
  transitionSeconds: number,
): number {
  if (phase === "transition") return transitionSeconds;
  return point.orbitEnabled ? point.duration : 0.001;
}

export function cruiseTransitionDuration(
  points: CruisePoint[],
  targetIndex: number,
  speedMps: number,
): number {
  const startingPoint = points[0];
  const target = points[targetIndex];
  const previous = points[targetIndex - 1] ?? startingPoint;
  const travelSeconds =
    distanceMeters([
      [previous.lon, previous.lat],
      [target.lon, target.lat],
    ]) / speedMps;
  return Math.max(target.transition, travelSeconds);
}

export function cruiseSeekPhase(point: CruisePoint): CruisePhase {
  return point.orbitEnabled ? "orbit" : "transition";
}

/** Slider positions preserve progress inside the selected node's active phase. */
export function cruiseSeekPosition(value: number, pointCount: number) {
  const bounded = Math.max(0, Math.min(Math.max(0, pointCount - 1), value));
  const index = Math.floor(bounded);
  return { index, fraction: bounded - index };
}

export interface MapCruiseOptions {
  viewer: Viewer;
  points: CruisePoint[];
  onProgress: (progress: CruiseProgress) => void;
  speedMps?: number;
  routeHeightM?: number;
  isDisposed?: () => boolean;
}

/** 在既有 Cesium Viewer 上启动路径漫游，不负责创建 Viewer。 */
export function createMapCruiseController({
  viewer: v,
  points,
  onProgress,
  speedMps: requestedSpeedMps = 130,
  routeHeightM: requestedRouteHeightM = 500,
  isDisposed = () => false,
}: MapCruiseOptions): CruiseController {
  if (!points.length) throw new Error("漫游至少需要一个点位");
  const speedMps = Number.isFinite(requestedSpeedMps)
    ? Math.max(10, Math.min(1000, requestedSpeedMps))
    : 130;
  const routeHeightM = Number.isFinite(requestedRouteHeightM)
    ? Math.max(0, Math.min(10000, requestedRouteHeightM))
    : 500;
  const startingPoint = points[0];
  const routeAltitude = (lon: number, lat: number, fallback: number) =>
    routeAltitudeMeters(v, lon, lat, fallback, routeHeightM);
  const headingBetween = (
    from: { lon: number; lat: number },
    to: { lon: number; lat: number },
    fallback: number,
  ) => {
    if (from.lon === to.lon && from.lat === to.lat) return fallback;
    const fromLat = CesiumMath.toRadians(from.lat);
    const toLat = CesiumMath.toRadians(to.lat);
    const deltaLon = CesiumMath.toRadians(to.lon - from.lon);
    const y = Math.sin(deltaLon) * Math.cos(toLat);
    const x =
      Math.cos(fromLat) * Math.sin(toLat) -
      Math.sin(fromLat) * Math.cos(toLat) * Math.cos(deltaLon);
    return Math.atan2(y, x);
  };
  let index = 0;
  let elapsed = 0;
  let phase: CruisePhase = "transition";
  let paused = false;
  let stopped = false;
  let frameId = 0;
  let last = performance.now();
  let lastReport = 0;
  const transitionDuration = (targetIndex: number) =>
    cruiseTransitionDuration(points, targetIndex, speedMps);
  const report = (state: CruiseProgress["state"]) => {
    const point = points[index];
    onProgress({
      index,
      phase,
      state,
      fraction: Math.min(
        1,
        elapsed /
          cruiseSegmentDuration(
            phase,
            point,
            transitionDuration(index),
          ),
      ),
    });
  };
  const focusPoint = (point: CruisePoint) => {
    const next = points[points.indexOf(point) + 1];
    v.camera.lookAt(
      Cartesian3.fromDegrees(
        point.lon,
        point.lat,
        routeAltitude(point.lon, point.lat, point.height),
      ),
      new HeadingPitchRange(
        point.bookmarkId && point.view ? point.view.heading : next ? headingBetween(point, next, 0) : 0,
        point.bookmarkId && point.view ? point.view.pitch : CesiumMath.toRadians(point.pitch),
        point.radius,
      ),
    );
    v.scene.requestRender();
  };
  const stop = () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(frameId);
    if (!v.isDestroyed()) {
      v.camera.lookAtTransform(Matrix4.IDENTITY);
      v.scene.requestRender();
    }
    report("stopped");
  };
  focusPoint(points[0]);
  const tick = (now: number) => {
    if (stopped || isDisposed()) return;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (!paused) {
      elapsed += dt;
      const p = points[index];
      const previous = points[index - 1] ?? startingPoint;
      const next = points[index + 1];
      const routeHeading =
        phase === "transition"
          ? headingBetween(previous, p, v.camera.heading)
          : next
            ? headingBetween(p, next, v.camera.heading)
            : index > 0
              ? headingBetween(previous, p, v.camera.heading)
              : v.camera.heading;
      const duration = cruiseSegmentDuration(
        phase,
        p,
        transitionDuration(index),
      );
      const t = Math.min(1, elapsed / duration);
      const k =
        phase === "transition"
          ? p.curve === "linear"
            ? t
            : t * t * (3 - 2 * t)
          : 1;
      const lon = previous.lon + (p.lon - previous.lon) * k;
      const lat = previous.lat + (p.lat - previous.lat) * k;
      const baseHeight = previous.height + (p.height - previous.height) * k;
      const heading =
        phase === "orbit" && p.orbitEnabled
          ? t * CesiumMath.toRadians(p.angle ?? 0) * p.loops * p.direction
          : 0;
      v.camera.lookAt(
        Cartesian3.fromDegrees(
          lon,
          lat,
          routeAltitude(lon, lat, baseHeight) +
            (phase === "transition" ? Math.sin(Math.PI * t) * (p.flightHeight ?? 3000) : 0),
        ),
        new HeadingPitchRange(
          (p.bookmarkId && p.view ? p.view.heading : routeHeading) + heading,
          p.bookmarkId && p.view ? p.view.pitch : CesiumMath.toRadians(p.pitch),
          p.radius,
        ),
      );
      v.scene.requestRender();
      if (now - lastReport > 100) {
        report("playing");
        lastReport = now;
      }
      if (t === 1) {
        elapsed = 0;
        if (phase === "transition" && p.orbitEnabled) phase = "orbit";
        else if (index < points.length - 1) {
          index++;
          phase = "transition";
        } else {
          stopped = true;
          v.camera.lookAtTransform(Matrix4.IDENTITY);
          onProgress({ index, phase, state: "complete", fraction: 1 });
          return;
        }
      }
    }
    frameId = requestAnimationFrame(tick);
  };
  report("playing");
  frameId = requestAnimationFrame(tick);
  return {
    pause() {
      paused = true;
      report("paused");
    },
    resume() {
      paused = false;
      last = performance.now();
      report("playing");
    },
    seek(nextIndex) {
      if (stopped || !Number.isFinite(nextIndex)) return;
      const position = cruiseSeekPosition(nextIndex, points.length);
      index = position.index;
      phase = cruiseSeekPhase(points[index]);
      elapsed =
        position.fraction *
        cruiseSegmentDuration(phase, points[index], transitionDuration(index));
      focusPoint(points[index]);
      report(paused ? "paused" : "playing");
    },
    stop,
  };
}
