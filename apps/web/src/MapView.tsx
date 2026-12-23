import { loadBoundaryResource } from "./boundaryResource";
import { createFlowDemo } from "./flowDemo";
import { createWeatherPostProcess } from "./weatherPostProcess";
import { UiButton } from "./ui/controls";
import { useEffect, useRef, useState } from "react";
import { Alert } from "antd";
import {
  Viewer,
  HeightReference,
  Cartographic,
  Math as CesiumMath,
  HorizontalOrigin,
  PolygonHierarchy,
  Transforms,
  HeadingPitchRoll,
  Color,
  Cartesian3,
  CustomDataSource,
  Cartesian2,
  VerticalOrigin,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  EllipsoidTerrainProvider,
  Credit,
  CreditDisplay,
} from "cesium";
import "cesium/Build/Cesium/Widgets/widgets.css";
import type {
  SceneConfig,
  Station,
  LayerDescriptor,
  DataFrame,
  MockWeatherTopic,
} from "@dtv/contracts";
import { LayerRuntime, type LayerHandle, type MapFacade } from "@dtv/sdk";
import { runtimeConfig } from "./api";
import { distanceMeters, areaMeters, type Coordinate } from "@dtv/contracts";
import { parseAdministrativePolygons } from "./administrativeBoundary";
import { createMapCruiseController } from "./map/cruiseController";
import { createMapLayer } from "./map/createMapLayer";
import {
  attachCruisePathOverlay,
  createDeviceAlertController,
} from "./map/mapOverlays";
import { flyToSceneHome } from "./map/sceneHomeCamera";
import { attachViewerBasemapAndTerrain } from "./map/viewerBasemapTerrain";
import { buildWeatherDemoPlan } from "./weatherScenario";
import { createWeatherScenarioOverlay } from "./map/weatherScenarioOverlay";
interface Props {
  scene: SceneConfig;
  activeMenu: string;
  stations: Station[];
  layers: LayerDescriptor[];
  time: string;
  dataRevision?: number;
  onReady: (runtime: LayerRuntime, map: MapFacade) => void;
  onStation: (station: Station) => void;
  resolvePluginFrame?: (
    id: string,
    time: string,
    signal: AbortSignal,
  ) => Promise<DataFrame | null>;
  onFrame?: (id: string, frame: DataFrame) => void;
}

export default function MapView({
  scene,
  activeMenu,
  stations,
  layers,
  time,
  dataRevision = 0,
  onReady,
  onStation,
  onFrame,
  resolvePluginFrame,
}: Props) {
  const pluginFrame = useRef(resolvePluginFrame);
  pluginFrame.current = resolvePluginFrame;
  const previousLayerIds = useRef(new Set(layers.map((layer) => layer.id)));
  const previousTime = useRef(time);
  const previousDataRevision = useRef(dataRevision);
  const previousStationSignature = useRef(stations.map((station) => station.id).join("\0"));
  const previousMenu = useRef(activeMenu);
  const frameCallback = useRef(onFrame);
  frameCallback.current = onFrame;
  const latestStations = useRef(stations),
    latestLayers = useRef(layers);
  latestStations.current = stations;
  latestLayers.current = layers;
  const container = useRef<HTMLDivElement>(null),
    currentTime = useRef(time),
    runtimeRef = useRef<LayerRuntime | null>(null),
    viewerRef = useRef<Viewer | null>(null);
  const [error, setError] = useState("");
  const [moving, setMoving] = useState(false);
  const [cameraRevision, setCameraRevision] = useState(0);
  useEffect(() => {
    if (previousMenu.current === activeMenu) return;
    previousMenu.current = activeMenu;
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;
    viewer.camera.cancelFlight();
    viewer.camera.setView({
      destination: Cartesian3.fromDegrees(...scene.center, scene.height),
      orientation: {
        heading: 0,
        pitch: CesiumMath.toRadians(-90),
        roll: 0,
      },
    });
    viewer.scene.requestRender();
  }, [activeMenu, scene.center, scene.height]);
  currentTime.current = time;
  // 地图引擎只在地图组件挂载时加载；场景切换和卸载必须销毁 Viewer 与图层资源。
  useEffect(() => {
    let disposed = false;
    const lifecycle = new AbortController();
    let viewer: Viewer | undefined;
    const removeCameraListeners: Array<() => void> = [];
    let basemapTerrain: ReturnType<typeof attachViewerBasemapAndTerrain> | undefined;
    let runtime: LayerRuntime | undefined;
    let handler: ScreenSpaceEventHandler | undefined;
    let stopWeather: (() => void) | undefined;
    let disposeWeatherScenario: (() => void) | undefined;
    let drawing: {
      kind: "distance" | "area";
      points: Coordinate[];
      onUpdate: (points: Coordinate[], done: boolean) => void;
    } | null = null;
    let pickOnce: ((lon: number, lat: number, height: number) => void) | null =
      null;
    let restorePickCursor: (() => void) | null = null;
    let stopCruise: (() => void) | null = null;
    let stopFlowDemo: (() => void) | null = null;
    let drawingSource: CustomDataSource | undefined;
    // Cesium 与本地运行配置异步初始化；未完成前卸载时不再创建浏览器资源。
    const initialize = async () => {
      try {
        const config = await runtimeConfig(lifecycle.signal);
        if (disposed || !container.current) return;
        // 默认地图不调用 Cesium ion，因此移除 Cesium 自动添加的 ion 品牌标识。
        // 数据源自己的版权署名仍走 CreditDisplay；若后续真正接入 ion，ion 返回的署名会再次显示。
        CreditDisplay.cesiumCredit = new Credit("", true);
        viewer = new Viewer(container.current, {
          baseLayer: false,
          baseLayerPicker: false,
          geocoder: false,
          animation: false,
          timeline: false,
          homeButton: false,
          sceneModePicker: false,
          navigationHelpButton: false,
          fullscreenButton: false,
          infoBox: false,
          selectionIndicator: false,
          terrainProvider: new EllipsoidTerrainProvider(),
          requestRenderMode: true,
          maximumRenderTimeChange: Infinity,
          contextOptions: { webgl: { alpha: false } },
        });
        const v = viewer;
        viewerRef.current = v;
        // Cesium 默认从全球视角起步；先瞬间落到场景中心，避免首屏绕球飞行。
        v.camera.setView({
          destination: Cartesian3.fromDegrees(...scene.center, scene.height),
          orientation: {
            heading: 0,
            pitch: CesiumMath.toRadians(-90),
            roll: 0,
          },
        });
        v.scene.requestRender();
        const skyAtmosphere = v.scene.skyAtmosphere;
        let disposeWeatherEffect: (() => void) | undefined;
        const baseWeatherAppearance = {
          fogEnabled: v.scene.fog.enabled,
          fogDensity: v.scene.fog.density,
          fogMinimumBrightness: v.scene.fog.minimumBrightness,
          atmosphereHue: skyAtmosphere?.hueShift,
          atmosphereSaturation: skyAtmosphere?.saturationShift,
          atmosphereBrightness: skyAtmosphere?.brightnessShift,
        };
        const clearWeather = () => {
          // 场景发布会重建 Viewer，旧工作区的清理回调可能随后才运行。
          if (v.isDestroyed()) return;
          disposeWeatherEffect?.();
          disposeWeatherEffect = undefined;
          // 切换天气时还原场景大气参数，避免多个效果叠加。
          v.scene.fog.enabled = baseWeatherAppearance.fogEnabled;
          v.scene.fog.density = baseWeatherAppearance.fogDensity;
          v.scene.fog.minimumBrightness = baseWeatherAppearance.fogMinimumBrightness;
          if (skyAtmosphere) {
            skyAtmosphere.hueShift = baseWeatherAppearance.atmosphereHue ?? 0;
            skyAtmosphere.saturationShift = baseWeatherAppearance.atmosphereSaturation ?? 0;
            skyAtmosphere.brightnessShift = baseWeatherAppearance.atmosphereBrightness ?? 0;
          }
          if (!v.isDestroyed()) v.scene.requestRender();
        };
        const setWeather = (kind: "none" | "rain" | "snow" | "fog") => {
          clearWeather();
          if (kind === "none" || v.isDestroyed()) return;
          // 对齐 Mars3D 的后处理机制，效果始终覆盖当前相机视口。
          disposeWeatherEffect = createWeatherPostProcess(v.scene, kind);
          if (kind === "rain") {
            if (skyAtmosphere) {
              skyAtmosphere.hueShift = -0.12;
              skyAtmosphere.saturationShift = -0.18;
              skyAtmosphere.brightnessShift = -0.16;
            }
          } else if (kind === "snow") {
            if (skyAtmosphere) {
              skyAtmosphere.hueShift = -0.08;
              skyAtmosphere.saturationShift = -0.32;
              skyAtmosphere.brightnessShift = -0.08;
            }
          }
          v.scene.requestRender();
        };
        stopWeather = clearWeather;
        removeCameraListeners.push(
          v.camera.moveStart.addEventListener(() => {
            if (!disposed) setMoving(true);
          }),
        );
        removeCameraListeners.push(
          v.camera.moveEnd.addEventListener(() => {
            if (!disposed) {
              setMoving(false);
              setCameraRevision((value) => value + 1);
            }
          }),
        );
        let cameraTouched = false;
        const markCameraTouched = () => {
          cameraTouched = true;
        };
        v.scene.canvas.addEventListener("pointerdown", markCameraTouched, true);
        v.scene.canvas.addEventListener("wheel", markCameraTouched, true);
        removeCameraListeners.push(() => {
          v.scene.canvas.removeEventListener(
            "pointerdown",
            markCameraTouched,
            true,
          );
          v.scene.canvas.removeEventListener("wheel", markCameraTouched, true);
        });
        basemapTerrain = attachViewerBasemapAndTerrain({
          viewer: v,
          config,
          isDisposed: () => disposed,
          setError,
        });
        void flyToSceneHome({
          viewer: v,
          scene,
          signal: lifecycle.signal,
          isDisposed: () => disposed,
          hasUserMovedCamera: () => cameraTouched,
        });
        let boundaryPolygonsPromise: Promise<ReturnType<typeof parseAdministrativePolygons>> | undefined;
        const loadBoundaryPolygons = async () => {
          if (!scene.boundaryUrl) return null;
          boundaryPolygonsPromise ??= loadBoundaryResource(scene.boundaryUrl, lifecycle.signal)
            .then(parseAdministrativePolygons);
          return boundaryPolygonsPromise;
        };
        const createLayer = async (
          id: string,
          signal: AbortSignal,
        ): Promise<LayerHandle> =>
          createMapLayer({
            viewer: v,
            scene,
            id,
            signal,
            layers: latestLayers.current,
            stations: latestStations.current,
            getCurrentTime: () => currentTime.current,
            setCurrentTime: (time) => {
              currentTime.current = time;
            },
            requestLayerReload: async (layerId) => {
              await runtime?.toggle(layerId, true);
            },
            mapContainer: container.current,
            isDisposed: () => disposed,
            loadBoundaryPolygons,
            resolvePluginFrame: (layerId, time, frameSignal) =>
              pluginFrame.current?.(layerId, time, frameSignal) ?? Promise.resolve(null),
            onFrame: (layerId, frame) => frameCallback.current?.(layerId, frame),
          });
        previousLayerIds.current = new Set(
          latestLayers.current.map((layer) => layer.id),
        );
        runtime = new LayerRuntime(createLayer);
        runtimeRef.current = runtime;
        drawingSource = new CustomDataSource("drawing");
        void v.dataSources.add(drawingSource);
        const clearDrawing = () => {
          if (v.isDestroyed()) return;
          drawing = null;
          pickOnce = null;
          restorePickCursor?.();
          restorePickCursor = null;
          drawingSource?.entities.removeAll();
          v.scene.requestRender();
        };
        const deviceAlert = createDeviceAlertController(v);
        const map: MapFacade = {
          setEnvironment: setWeather,
          showWeatherDemo: (topic: MockWeatherTopic | null, validTime = "") => {
            disposeWeatherScenario?.();
            disposeWeatherScenario = undefined;
            setWeather("none");
            if (!topic || disposed || v.isDestroyed()) return;
            const plan = buildWeatherDemoPlan(topic, scene.center);
            const dataSource = new CustomDataSource(`weather-demo-${topic}`);
            void v.dataSources.add(dataSource);
            const parsedTime = Date.parse(validTime);
            const disposeOverlay = createWeatherScenarioOverlay(
              dataSource.entities,
              v.scene,
              plan,
              Number.isFinite(parsedTime) ? parsedTime % 3000 : 0,
            );
            disposeWeatherScenario = () => {
              disposeOverlay();
              if (!v.isDestroyed()) v.dataSources.remove(dataSource, true);
            };
            setWeather(plan.effect);
          },
          showDeviceAlert: (device) => deviceAlert.show(device),
          clearDeviceAlert: () => deviceAlert.clear(),
          showCruisePath: (points, routeHeightM = 500) =>
            attachCruisePathOverlay(v, points, routeHeightM),
          tilt: () => {
            v.camera.setView({
              orientation: {
                heading: v.camera.heading,
                pitch: Math.max(-1.5, v.camera.pitch + 0.2),
                roll: 0,
              },
            });
            v.scene.requestRender();
          },
          rotate: () => {
            v.camera.setView({
              orientation: {
                heading: v.camera.heading + 0.3,
                pitch: v.camera.pitch,
                roll: 0,
              },
            });
            v.scene.requestRender();
          },
          captureView: () => {
            const p = v.camera.positionCartographic;
            return {
              lon: CesiumMath.toDegrees(p.longitude),
              lat: CesiumMath.toDegrees(p.latitude),
              height: p.height,
              heading: v.camera.heading,
              pitch: v.camera.pitch,
              roll: v.camera.roll,
            };
          },
          restoreView: (view) =>
            v.camera.flyTo({
              destination: Cartesian3.fromDegrees(
                view.lon,
                view.lat,
                view.height,
              ),
              orientation: {
                heading: view.heading,
                pitch: view.pitch,
                roll: view.roll,
              },
              duration: 0.7,
            }),
          beginMeasure: (kind, onUpdate) => {
            stopCruise?.();
            clearDrawing();
            drawing = { kind, points: [], onUpdate };
            return clearDrawing;
          },
          pickCoordinate: (callback) => {
            stopCruise?.();
            clearDrawing();
            pickOnce = callback;
            const canvas = v.scene.canvas;
            const previousCursor = canvas.style.cursor;
            canvas.style.cursor = "crosshair";
            restorePickCursor = () => {
              canvas.style.cursor = previousCursor;
            };
            return clearDrawing;
          },
          placeModel: (url, lon, lat, height, scale, heading) => {
            const position = Cartesian3.fromDegrees(lon, lat, height);
            const entity = v.entities.add({
              position,
              orientation: Transforms.headingPitchRollQuaternion(
                position,
                new HeadingPitchRoll(CesiumMath.toRadians(heading), 0, 0),
              ),
              model: { uri: url, scale, minimumPixelSize: 24 },
            });
            v.scene.requestRender();
            return () => {
              if (!v.isDestroyed()) {
                v.entities.remove(entity);
                v.scene.requestRender();
              }
            };
          },
          startCruise: (points, onProgress, requestedSpeedMps = 130, requestedRouteHeightM = 500) => {
            stopCruise?.();
            clearDrawing();
            const controller = createMapCruiseController({
              viewer: v,
              points,
              onProgress,
              speedMps: requestedSpeedMps,
              routeHeightM: requestedRouteHeightM,
              isDisposed: () => disposed,
            });
            stopCruise = () => controller.stop();
            return controller;
          },
          showFlowDemo: (enabled) => {
            stopFlowDemo?.();
            stopFlowDemo = null;
            if (!enabled || !container.current || disposed) return;
            stopFlowDemo = createFlowDemo(v, container.current, scene.center).dispose;
          },
          flyTo: (lon, lat, height = scene.height * 0.65) =>
            v.camera.flyTo({
              destination: Cartesian3.fromDegrees(lon, lat, height),
              duration: 0.7,
            }),
          zoom: (factor) => {
            v.camera.zoomIn(
              v.camera.positionCartographic.height * (1 - factor),
            );
            v.scene.requestRender();
          },
          north: () => {
            v.camera.setView({
              orientation: { heading: 0, pitch: v.camera.pitch, roll: 0 },
            });
            v.scene.requestRender();
          },
          setMode: (mode) => {
            if (mode === "2d") v.scene.morphTo2D(0.5);
            else v.scene.morphTo3D(0.5);
          },
        };
        handler = new ScreenSpaceEventHandler(v.scene.canvas);
        handler.setInputAction((click: { position: Cartesian2 }) => {
          if (drawing || pickOnce) {
            const ray = v.camera.getPickRay(click.position);
            // 优先拾取实际地形；地形瓦片尚未加载或服务不可用时回退到椭球，保证仍可添加坐标点。
            const world =
              (ray ? v.scene.globe.pick(ray, v.scene) : undefined) ??
              v.camera.pickEllipsoid(click.position, v.scene.globe.ellipsoid);
            if (!world) return;
            const c = Cartographic.fromCartesian(world);
            const lon = CesiumMath.toDegrees(c.longitude),
              lat = CesiumMath.toDegrees(c.latitude);
            if (pickOnce) {
              const callback = pickOnce;
              pickOnce = null;
              restorePickCursor?.();
              restorePickCursor = null;
              callback(lon, lat, c.height);
              return;
            }
            if (drawing) {
              drawing.points.push([lon, lat]);
              const pts = drawing.points;
              drawingSource?.entities.removeAll();
              drawingSource?.entities.add({
                polyline: {
                  clampToGround: true,
                  positions: Cartesian3.fromDegreesArray(pts.flat()),
                  width: 3,
                  material: Color.CYAN,
                },
              });
              if (drawing.kind === "area" && pts.length >= 3)
                drawingSource?.entities.add({
                  polygon: {
                    heightReference: HeightReference.CLAMP_TO_GROUND,
                    hierarchy: new PolygonHierarchy(
                      Cartesian3.fromDegreesArray(pts.flat()),
                    ),
                    material: Color.CYAN.withAlpha(0.25),
                  },
                });
              pts.forEach(([pointLon, pointLat], pointIndex) => {
                drawingSource?.entities.add({
                  position: Cartesian3.fromDegrees(pointLon, pointLat, 15),
                  point: {
                    pixelSize: 13,
                    color: Color.fromCssColorString("#1263c4"),
                    outlineColor: Color.WHITE,
                    outlineWidth: 3,
                    heightReference: HeightReference.RELATIVE_TO_GROUND,
                    disableDepthTestDistance: Number.POSITIVE_INFINITY,
                  },
                  label: {
                    text: String(pointIndex + 1),
                    font: "bold 11px sans-serif",
                    fillColor: Color.WHITE,
                    showBackground: true,
                    backgroundColor: Color.fromCssColorString("#163d61").withAlpha(0.9),
                    pixelOffset: new Cartesian2(0, -19),
                    heightReference: HeightReference.RELATIVE_TO_GROUND,
                    disableDepthTestDistance: Number.POSITIVE_INFINITY,
                  },
                });
              });
              drawingSource?.entities.add({
                position: world,
                label: {
                  heightReference: HeightReference.CLAMP_TO_GROUND,
                  text:
                    drawing.kind === "distance"
                      ? `${(distanceMeters(pts) / 1000).toFixed(3)} km`
                      : `${(areaMeters(pts) / 1e6).toFixed(3)} km²`,
                  font: "16px sans-serif",
                  fillColor: Color.WHITE,
                  showBackground: true,
                  backgroundColor: Color.fromCssColorString("#163d61").withAlpha(0.9),
                  horizontalOrigin: HorizontalOrigin.LEFT,
                  verticalOrigin: VerticalOrigin.CENTER,
                  pixelOffset: new Cartesian2(18, 0),
                  disableDepthTestDistance: Number.POSITIVE_INFINITY,
                },
              });
              drawing.onUpdate([...pts], false);
              v.scene.requestRender();
              return;
            }
          }
          const pick = v.scene.pick(click.position);
          const station = latestStations.current.find(
            (s) => s.id === pick?.id?.id,
          );
          if (station) onStation(station);
        }, ScreenSpaceEventType.LEFT_CLICK);
        handler.setInputAction(() => {
          if (drawing) {
            drawing.onUpdate([...drawing.points], true);
            drawing = null;
          }
        }, ScreenSpaceEventType.RIGHT_CLICK);
        handler.setInputAction(
          () => stopCruise?.(),
          ScreenSpaceEventType.LEFT_DOWN,
        );
        onReady(runtime, map);
        if (latestLayers.current.some((layer) => layer.id === "boundary"))
          void runtime.toggle("boundary", true);
        if (latestLayers.current.some((layer) => layer.id === "stations"))
          void runtime.toggle("stations", true);
      } catch (e) {
        if (!disposed)
          setError(e instanceof Error ? e.message : "地图初始化失败");
      }
    };
    void initialize();
    return () => {
      // 先标记异步流程失效，再停止漫游、卸载图层和销毁 Cesium 输入及 Viewer。
      disposed = true;
      lifecycle.abort();
      basemapTerrain?.dispose();
      removeCameraListeners.forEach((remove) => remove());
      stopCruise?.();
      stopWeather?.();
      disposeWeatherScenario?.();
      stopFlowDemo?.();
      runtime?.dispose();
      runtimeRef.current = null;
      viewerRef.current = null;
      handler?.destroy();
      if (viewer && !viewer.isDestroyed()) viewer.destroy();
    };
  }, [scene, onReady, onStation]);
  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime) return;
    const nextIds = new Set(layers.map((layer) => layer.id));
    const added = [...nextIds].filter((id) => !previousLayerIds.current.has(id));
    const removed = [...previousLayerIds.current].filter((id) => !nextIds.has(id));
    for (const id of removed) void runtime.toggle(id, false);
    const timeChanged = previousTime.current !== time;
    const dataChanged = previousDataRevision.current !== dataRevision;
    const stationSignature = stations.map((station) => station.id).join("\0");
    const stationsChanged = previousStationSignature.current !== stationSignature;
    previousLayerIds.current = nextIds;
    previousTime.current = time;
    previousDataRevision.current = dataRevision;
    previousStationSignature.current = stationSignature;
    for (const layer of layers) {
      if (layer.id === "boundary" || !["on", "loading", "error"].includes(runtime.snapshot(layer.id).status)) continue;
      const stationLayer = layer.id === "stations" || layer.rendererType === "station";
      if (added.includes(layer.id) || (stationLayer && stationsChanged) || (timeChanged && layer.id !== "stations") || (dataChanged && layer.id !== "stations"))
        void runtime.toggle(layer.id, true);
    }
  }, [time, stations, layers, dataRevision]);
  return (
    <>
      <div
        ref={container}
        className="map-canvas"
        aria-label="三维交互地图"
        aria-busy={moving}
        data-camera-revision={cameraRevision}
        data-active-menu={activeMenu}
        data-visible-stations={stations.length}
      />
      {error && (
        <Alert
          className="map-error"
          type="error"
          showIcon
          message={error}
          action={
            <UiButton size="small" onClick={() => window.location.reload()}>
              重新加载
            </UiButton>
          }
        />
      )}
    </>
  );
}
