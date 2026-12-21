import {
  Cartesian2,
  Cartesian3,
  Color,
  ColorMaterialProperty,
  ConstantProperty,
  CustomDataSource,
  HeightReference,
  ImageMaterialProperty,
  LabelStyle,
  PolylineArrowMaterialProperty,
  Rectangle,
  VerticalOrigin,
  type Entity,
  type Viewer,
} from "cesium";
import type { DataFrame, LayerDescriptor, SceneConfig, Station } from "@dtv/contracts";
import type { LayerHandle } from "@dtv/sdk";
import { api } from "../api";
import { administrativeBounds, parseAdministrativeBoundary, parseAdministrativePolygons } from "../administrativeBoundary";
import { createStationMarker } from "../stationIcons";
import { getLayerPalette, gridCellValueRange } from "./layerPalettes";
import { clipRasterToBoundary } from "./rasterMask";

export interface CreateMapLayerParams {
  viewer: Viewer;
  scene: SceneConfig;
  id: string;
  signal: AbortSignal;
  layers: LayerDescriptor[];
  stations: Station[];
  getCurrentTime: () => string;
  setCurrentTime: (time: string) => void;
  requestLayerReload: (id: string) => Promise<void>;
  mapContainer: HTMLDivElement | null;
  isDisposed: () => boolean;
  loadBoundaryPolygons: () => Promise<ReturnType<typeof parseAdministrativePolygons> | null>;
  resolvePluginFrame?: (
    id: string,
    time: string,
    signal: AbortSignal,
  ) => Promise<DataFrame | null>;
  onFrame?: (id: string, frame: DataFrame) => void;
}

export async function createMapLayer({
  viewer: v,
  scene,
  id,
  signal,
  layers,
  stations,
  getCurrentTime,
  setCurrentTime,
  requestLayerReload,
  mapContainer,
  isDisposed,
  loadBoundaryPolygons,
  resolvePluginFrame,
  onFrame,
}: CreateMapLayerParams): Promise<LayerHandle> {
  const descriptor = layers.find((layer) => layer.id === id);
  if (!descriptor) throw new Error("图层不存在");
  if (!descriptor.available) throw new Error(descriptor.reason ?? "未接入数据");
  const customFrame = id.includes(".")
    ? await resolvePluginFrame?.(id, getCurrentTime(), signal)
    : null;
  if (id.includes(".") && !customFrame) throw new Error("插件Provider不可用");
  const frame =
    id === "boundary"
      ? null
      : (customFrame ?? (await api.data(id, scene.id, getCurrentTime(), signal)));
  if (signal.aborted || isDisposed()) throw new Error("加载已取消");
  const source = new CustomDataSource(id);
  let rasterCanvas: HTMLCanvasElement | undefined;
  let windOverlay: { dispose(): void; setOpacity(value: number): void } | null =
    null;
  const [lon, lat] = scene.center;
  const palette = getLayerPalette(id);
  const values = frame?.observations ?? [];
          if (id === "boundary") {
            if (scene.boundaryUrl) {
              const response = await fetch(scene.boundaryUrl, { signal });
              if (!response.ok) throw new Error("行政边界数据加载失败");
              const boundaries = parseAdministrativeBoundary(
                await response.json(),
              );
              if (signal.aborted || isDisposed()) throw new Error("加载已取消");
              for (const boundary of boundaries) {
                source.entities.add({
                  name: boundary.name,
                  polyline: {
                    positions: Cartesian3.fromDegreesArray(
                      boundary.coordinates,
                    ),
                    clampToGround: true,
                    width: 5,
                    material: Color.fromCssColorString("#20b5da"),
                  },
                });
              }
            } else {
              source.entities.add({
                polyline: {
                  clampToGround: true,
                  positions: Cartesian3.fromDegreesArray([
                    lon - 0.55,
                    lat - 0.42,
                    lon + 0.62,
                    lat - 0.42,
                    lon + 0.62,
                    lat + 0.48,
                    lon - 0.55,
                    lat + 0.48,
                    lon - 0.55,
                    lat - 0.42,
                  ]),
                  width: 5,
                  material: Color.fromCssColorString("#20b5da"),
                },
              });
              source.entities.add({
                position: Cartesian3.fromDegrees(lon + 0.42, lat + 0.45),
                label: {
                  text: "示例范围 · 非行政边界",
                  heightReference: HeightReference.CLAMP_TO_GROUND,
                  font: "14px sans-serif",
                  fillColor: Color.fromCssColorString("#36586d"),
                  showBackground: true,
                  backgroundColor: Color.WHITE.withAlpha(0.85),
                  pixelOffset: new Cartesian2(0, -12),
                },
              });
            }
          } else if (customFrame) {
            for (const observation of values)
              source.entities.add({
                id: `${id}:${observation.stationId}`,
                position: Cartesian3.fromDegrees(
                  observation.location.lon,
                  observation.location.lat,
                  40,
                ),
                point: {
                  pixelSize: 12,
                  color: Color.fromCssColorString("#15a68b"),
                  outlineColor: Color.WHITE,
                  outlineWidth: 2,
                  heightReference: HeightReference.RELATIVE_TO_GROUND,
                  disableDepthTestDistance: Infinity,
                },
                label: {
                  text: `${observation.stationId} · ${observation.elements[descriptor.valueField ?? "temperatureC"] ?? "—"} ${customFrame.unit}\n${customFrame.source} · ${descriptor.name}`,
                  font: "12px sans-serif",
                  fillColor: Color.WHITE,
                  showBackground: true,
                  heightReference: HeightReference.RELATIVE_TO_GROUND,
                  pixelOffset: new Cartesian2(0, -22),
                  disableDepthTestDistance: Infinity,
                },
              });
          } else if (descriptor.rendererType === "station") {
            const visibleStations = stations.filter((s) =>
              id === "stations"
                ? s.type === "国家有人站"
                : s.type === descriptor.name,
            );
            await Promise.all(
              visibleStations.map(async (s) => {
                const marker = await createStationMarker(s.type);
                if (signal.aborted || isDisposed()) return;
                source.entities.add({
                  id: s.id,
                  position: Cartesian3.fromDegrees(s.lon, s.lat, 40),
                  billboard: {
                    image: marker,
                    width: 30,
                    height: 30,
                    heightReference: HeightReference.RELATIVE_TO_GROUND,
                    verticalOrigin: VerticalOrigin.BOTTOM,
                    disableDepthTestDistance: Infinity,
                  },
                  label: {
                    heightReference: HeightReference.RELATIVE_TO_GROUND,
                    text: `${s.name}\n${values.find((o) => o.stationId === s.id)?.elements.temperatureC ?? "—"} °C`,
                    font: "13px sans-serif",
                    fillColor: Color.fromCssColorString("#243244"),
                    outlineColor: Color.WHITE,
                    outlineWidth: 3,
                    style: LabelStyle.FILL_AND_OUTLINE,
                    verticalOrigin: VerticalOrigin.BOTTOM,
                    pixelOffset: new Cartesian2(0, -32),
                    disableDepthTestDistance: Infinity,
                  },
                });
              }),
            );
          } else if (
            [
              "radar",
              "satellite",
              "forecast",
              "temperature",
              "rainfall",
              "humidity",
            ].includes(id)
          ) {
            const { rasterizeObservationField, rasterizeWeather } = await import(
              "../weatherRendering",
            );
            const isObservationField = id === "temperature" || id === "rainfall" || id === "humidity";
            const polygons = isObservationField ? await loadBoundaryPolygons() : null;
            if (signal.aborted || isDisposed()) throw new Error("加载已取消");
            const fieldBounds: [number, number, number, number] = polygons
              ? administrativeBounds(polygons)
              : [
              lon - 0.58,
              lat - 0.44,
              lon + 0.58,
              lat + 0.44,
            ];
            const raster =
              isObservationField
                ? rasterizeObservationField(
                    frame ?? {
                      observations: [],
                      source: "mock",
                      observedAt: "",
                      unit: "",
                      crs: "EPSG:4326",
                    },
                    id === "temperature"
                      ? "temperatureC"
                      : id === "rainfall"
                        ? "rainfallMm"
                        : "relativeHumidity",
                    fieldBounds,
                  )
                : rasterizeWeather(
                    frame?.gridCells ?? [],
                    id as "radar" | "satellite" | "forecast",
                  );
            if (raster) {
              rasterCanvas = document.createElement("canvas");
              rasterCanvas.width = raster.width;
              rasterCanvas.height = raster.height;
              const context = rasterCanvas.getContext("2d");
              if (!context) throw new Error("浏览器无法创建气象栅格画布");
              const pixels = context.createImageData(
                raster.width,
                raster.height,
              );
              pixels.data.set(raster.pixels);
              context.putImageData(pixels, 0, 0);
              if (polygons) clipRasterToBoundary(rasterCanvas, raster.bounds, polygons);
              source.entities.add({
                id: `${id}-raster`,
                rectangle: {
                  coordinates: Rectangle.fromDegrees(...raster.bounds),
                  material: new ImageMaterialProperty({
                    image: rasterCanvas,
                    transparent: true,
                  }),
                  heightReference: HeightReference.CLAMP_TO_GROUND,
                },
              });
            }
          } else if (id === "grid" && frame?.gridCells?.length) {
            const { rasterizeGridAnalysis } = await import("../weatherRendering");
            const polygons = await loadBoundaryPolygons();
            if (signal.aborted || isDisposed()) throw new Error("加载已取消");
            if (!polygons?.length) throw new Error("当前场景未配置行政边界，无法显示完整范围网格");
            const bounds = administrativeBounds(polygons);
            const raster = rasterizeGridAnalysis(frame.gridCells, bounds, palette);
            if (raster) {
              rasterCanvas = document.createElement("canvas");
              rasterCanvas.width = raster.width;
              rasterCanvas.height = raster.height;
              const context = rasterCanvas.getContext("2d");
              if (!context) throw new Error("浏览器无法创建气象栅格画布");
              const pixels = context.createImageData(raster.width, raster.height);
              pixels.data.set(raster.pixels);
              context.putImageData(pixels, 0, 0);
              clipRasterToBoundary(rasterCanvas, raster.bounds, polygons);
              source.entities.add({
                id: `${id}-raster`,
                rectangle: {
                  coordinates: Rectangle.fromDegrees(...raster.bounds),
                  material: new ImageMaterialProperty({ image: rasterCanvas, transparent: true }),
                  heightReference: HeightReference.CLAMP_TO_GROUND,
                },
              });
            }
          } else if (id === "wind") {
            const { createWindParticleOverlay } = await import("../windParticles");
            // 演示格点只在中心区有值，视觉风场可插值铺满区划；真实源严格使用原始覆盖范围。
            const windPolygons = frame?.source === "mock" ? await loadBoundaryPolygons() : null;
            if (signal.aborted || isDisposed()) throw new Error("加载已取消");
            if (mapContainer && frame?.gridCells?.length)
              windOverlay = createWindParticleOverlay(
                mapContainer,
                v.scene,
                frame.gridCells,
                windPolygons,
              );
          } else if (frame?.gridCells?.length) {
            for (const cell of frame.gridCells) {
              const range = gridCellValueRange(id);
              const bucket = Math.max(
                0,
                Math.min(
                  palette.length - 1,
                  Math.floor((cell.value / range) * palette.length),
                ),
              );
              const alpha =
                id === "satellite"
                  ? 0.15 + (cell.value / 100) * 0.52
                  : id === "warning"
                    ? cell.value === 0
                      ? 0.03
                      : 0.34 + (cell.value / range) * 0.5
                    : 0.4 + Math.min(1, cell.value / range) * 0.42;
              source.entities.add({
                id: cell.id,
                rectangle: {
                  coordinates: Rectangle.fromDegrees(...cell.bounds),
                  material: Color.fromCssColorString(palette[bucket]).withAlpha(
                    alpha,
                  ),
                  heightReference: HeightReference.CLAMP_TO_GROUND,
                },
              });
            }
          } else {
            for (let row = 0; row < 8; row++)
              for (let col = 0; col < 10; col++) {
                const x = lon - 0.55 + col * 0.117,
                  y = lat - 0.42 + row * 0.1125;
                const idx =
                  (row +
                    col +
                    new Date(
                      frame?.observedAt ?? getCurrentTime(),
                    ).getUTCHours() +
                    8) %
                  5;
                source.entities.add({
                  rectangle: {
                    coordinates: Rectangle.fromDegrees(
                      x,
                      y,
                      x + 0.115,
                      y + 0.111,
                    ),
                    material: Color.fromCssColorString(palette[idx]).withAlpha(
                      0.65,
                    ),
                    heightReference: HeightReference.CLAMP_TO_GROUND,
                  },
                });
              }
          }
  if (signal.aborted || isDisposed()) throw new Error("加载已取消");
  await v.dataSources.add(source);
  if (signal.aborted || isDisposed()) {
    if (!v.isDestroyed()) v.dataSources.remove(source, true);
    throw new Error("加载已取消");
  }
  const baseColors = new Map<Entity, Color>();
  source.entities.values.forEach((entity) => {
    const material = entity.rectangle?.material;
    if (material instanceof ColorMaterialProperty || material instanceof ImageMaterialProperty)
      baseColors.set(entity, material.color?.getValue(v.clock.currentTime) ?? Color.WHITE);
  });
  if (frame) onFrame?.(id, frame);
  const arrowColors = new Map<Entity, Color>();
  for (const entity of source.entities.values) {
    const material = entity.polyline?.material;
    if (material instanceof PolylineArrowMaterialProperty)
      arrowColors.set(entity, material.color?.getValue(v.clock.currentTime) ?? Color.WHITE);
  }
  v.scene.requestRender();
  return {
    setOpacity(value) {
      windOverlay?.setOpacity(value);
      source.entities.values.forEach((entity) => {
        const color = baseColors.get(entity);
        if (color && entity.rectangle) {
          const material = entity.rectangle.material;
          if (material instanceof ImageMaterialProperty)
            material.color = new ConstantProperty(color.withAlpha(color.alpha * value));
          else
            entity.rectangle.material = new ColorMaterialProperty(color.withAlpha(color.alpha * value));
        }
        if (entity.point)
          entity.point.color = new ConstantProperty(Color.fromCssColorString("#1263c4").withAlpha(value));
        if (entity.label) {
          entity.label.fillColor = new ConstantProperty(Color.fromCssColorString("#243244").withAlpha(value));
          entity.label.outlineColor = new ConstantProperty(Color.WHITE.withAlpha(value));
          entity.label.backgroundColor = new ConstantProperty(Color.WHITE.withAlpha(value * 0.85));
        }
        if (entity.polyline) {
          const arrowColor = arrowColors.get(entity);
          if (arrowColor && entity.polyline.material instanceof PolylineArrowMaterialProperty)
            entity.polyline.material.color = new ConstantProperty(arrowColor.withAlpha(value));
          else
            entity.polyline.material = new ColorMaterialProperty(Color.fromCssColorString("#20b5da").withAlpha(value));
        }
      });
      v.scene.requestRender();
    },
    async setTime(nextTime) {
      setCurrentTime(nextTime);
      await requestLayerReload(id);
    },
    dispose() {
      windOverlay?.dispose();
      windOverlay = null;
      if (rasterCanvas) {
        rasterCanvas.width = 0;
        rasterCanvas.height = 0;
      }
      if (!v.isDestroyed()) {
        v.dataSources.remove(source, true);
        v.scene.requestRender();
      }
    },
  };
}
