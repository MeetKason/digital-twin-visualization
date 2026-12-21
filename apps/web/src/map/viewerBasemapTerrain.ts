import {
  CesiumTerrainProvider,
  Color,
  EllipsoidTerrainProvider,
  Ion,
  TileMapServiceImageryProvider,
  TileProviderError,
  UrlTemplateImageryProvider,
  WebMapTileServiceImageryProvider,
  createWorldTerrainAsync,
  type Viewer,
  type TerrainProvider,
} from "cesium";
import type { RuntimeConfig } from "../api";
import { ImageryRecovery } from "../imageryRecovery";
import { createTiandituProvider } from "../tianditu";
import { createTiandituTerrainProvider } from "../tiandituTerrain";

export interface ViewerBasemapTerrainOptions {
  viewer: Viewer;
  config: RuntimeConfig;
  isDisposed: () => boolean;
  setError: (message: string) => void;
}

export interface ViewerBasemapTerrainHandles {
  dispose: () => void;
}

export function attachViewerBasemapAndTerrain({
  viewer: v,
  config,
  isDisposed,
  setError,
}: ViewerBasemapTerrainOptions): ViewerBasemapTerrainHandles {
  let disposeTerrain: (() => void) | undefined;
  let terrainLoadTimer: number | undefined;
  let removeTerrainErrorListener: (() => void) | undefined;
  let previousIonAccessToken: string | undefined;
  let activeIonAccessToken: string | undefined;

  const clearTerrainLoadTimer = () => {
    if (terrainLoadTimer !== undefined) {
      window.clearTimeout(terrainLoadTimer);
      terrainLoadTimer = undefined;
    }
  };

  if (config.basemap) {
    const b = config.basemap;
    if (b.type === "tianditu") {
      const provider = createTiandituProvider(config.tiandituKey ?? "");
      const tiandituLayer = v.imageryLayers.addImageryProvider(provider, 0);
      let imageryFailedOver = false;
      const recovery = new ImageryRecovery();
      provider.errorEvent.addEventListener((tileError) => {
        if (isDisposed() || imageryFailedOver || tileError.retry) return;
        if (recovery.record(tileError) !== "fallback") return;
        imageryFailedOver = true;
        void TileMapServiceImageryProvider.fromUrl(
          "/cesium/Assets/Textures/NaturalEarthII",
        )
          .then((fallbackProvider) => {
            if (isDisposed() || v.isDestroyed()) return;
            v.imageryLayers.addImageryProvider(fallbackProvider, 0);
            v.imageryLayers.remove(tiandituLayer, true);
            setError(
              "天地图影像瓦片访问失败，请检查浏览器端 Key、来源域名授权和网络连接；已切换本地底图",
            );
          })
          .catch(() => {
            if (!isDisposed()) {
              setError("天地图影像和本地底图均无法加载，请检查网络连接后重试");
            }
          });
      });
    } else {
      const provider =
        b.type === "wmts"
          ? new WebMapTileServiceImageryProvider({
              url: b.url ?? "",
              layer: b.layer ?? "",
              style: b.style ?? "default",
              format: b.format ?? "image/png",
              tileMatrixSetID: b.tileMatrixSetID ?? "w",
            })
          : new UrlTemplateImageryProvider({ url: b.url ?? "" });
      v.imageryLayers.addImageryProvider(provider, 0);
      provider.errorEvent.addEventListener(() =>
        setError("内网底图加载失败，请检查服务与权限"),
      );
    }
  } else {
    void TileMapServiceImageryProvider.fromUrl(
      "/cesium/Assets/Textures/NaturalEarthII",
    ).then((provider) => {
      if (isDisposed() || v.isDestroyed()) return;
      v.imageryLayers.addImageryProvider(provider, 0);
    });
  }

  const configuredTerrain = Boolean(
    (config.basemap?.type === "tianditu" && config.tiandituKey) ||
      config.terrainUrl ||
      config.cesiumIonAccessToken,
  );
  const setEllipsoidFallback = () => {
    if (isDisposed() || v.isDestroyed()) return;
    v.terrainProvider = new EllipsoidTerrainProvider();
    v.scene.globe.depthTestAgainstTerrain = false;
  };
  if (!configuredTerrain) {
    setEllipsoidFallback();
  } else {
    void (async () => {
      const useTiandituTerrain = Boolean(
        config.basemap?.type === "tianditu" && config.tiandituKey,
      );
      const providerName = useTiandituTerrain
        ? "天地图"
        : config.terrainUrl
          ? "内网地形服务"
          : "Cesium ion";
      try {
        let terrainPromise: Promise<TerrainProvider>;
        if (useTiandituTerrain) {
          const terrain = createTiandituTerrainProvider(config.tiandituKey!);
          disposeTerrain = () => terrain.dispose();
          terrainPromise = Promise.resolve(terrain);
        } else if (config.terrainUrl) {
          terrainPromise = CesiumTerrainProvider.fromUrl(config.terrainUrl);
        } else {
          const token = config.cesiumIonAccessToken;
          if (!token) throw new Error("未配置 Cesium ion 令牌");
          previousIonAccessToken = Ion.defaultAccessToken;
          activeIonAccessToken = token;
          Ion.defaultAccessToken = activeIonAccessToken;
          terrainPromise = createWorldTerrainAsync();
        }
        const terrainTimeout = new Promise<never>((_, reject) => {
          terrainLoadTimer = window.setTimeout(
            () => reject(new Error("地形服务连接超时")),
            15000,
          );
        });
        const terrain = await Promise.race([terrainPromise, terrainTimeout]);
        clearTerrainLoadTimer();
        if (isDisposed() || v.isDestroyed()) return;
        let terrainWarningShown = false;
        removeTerrainErrorListener = terrain.errorEvent.addEventListener(
          (tileError: TileProviderError) => {
            if (isDisposed() || v.isDestroyed()) return;
            if (tileError.timesRetried < 1) {
              tileError.retry = true;
              return;
            }
            if (terrainWarningShown) return;
            terrainWarningShown = true;
            console.warn(
              `${providerName}局部地形瓦片暂不可用，保留其余地形`,
            );
          },
        );
        v.terrainProvider = terrain;
        v.scene.globe.depthTestAgainstTerrain = true;
      } catch {
        clearTerrainLoadTimer();
        if (isDisposed()) return;
        setEllipsoidFallback();
        setError(
          `${providerName}真实地形加载失败，请检查令牌、授权范围和网络连接`,
        );
      }
    })();
  }

  v.scene.globe.baseColor = Color.fromCssColorString("#03060c");
  v.scene.backgroundColor = Color.fromCssColorString("#02040a");
  v.scene.globe.enableLighting = true;
  v.scene.verticalExaggeration = 1.2;
  v.scene.verticalExaggerationRelativeHeight = 0;

  return {
    dispose: () => {
      disposeTerrain?.();
      clearTerrainLoadTimer();
      removeTerrainErrorListener?.();
      if (
        activeIonAccessToken &&
        previousIonAccessToken !== undefined &&
        Ion.defaultAccessToken === activeIonAccessToken
      ) {
        Ion.defaultAccessToken = previousIonAccessToken;
      }
    },
  };
}
