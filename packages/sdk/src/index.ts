import type { LayerDescriptor } from "@dtv/contracts";
export {
  parsePluginCatalog,
  parsePluginManifest,
  verifyPluginIntegrity,
  verifyPluginSignature,
  type PluginManifest,
} from "./pluginManifest";
export interface LayerHandle {
  setOpacity(value: number): void;
  setTime(time: string): void | Promise<void>;
  dispose(): void;
}
export type LayerStatus = "off" | "loading" | "on" | "error";
export interface LayerState {
  status: LayerStatus;
  opacity: number;
  error?: string;
}
export class LayerRuntime {
  private states = new Map<string, LayerState>();
  private generations = new Map<string, number>();
  private handles = new Map<string, LayerHandle>();
  private listeners = new Set<() => void>();
  private disposed = false;
  constructor(
    private factory: (id: string, signal: AbortSignal) => Promise<LayerHandle>,
  ) {}
  private controllers = new Map<string, AbortController>();
  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }
  snapshot(id: string): LayerState {
    return this.states.get(id) ?? { status: "off", opacity: 0.8 };
  }
  private emit() {
    this.listeners.forEach((fn) => fn());
  }
  async toggle(id: string, visible: boolean) {
    if (this.disposed) return;
    const generation = (this.generations.get(id) ?? 0) + 1;
    this.generations.set(id, generation);
    this.controllers.get(id)?.abort();
    this.controllers.delete(id);
    this.handles.get(id)?.dispose();
    this.handles.delete(id);
    const opacity = this.snapshot(id).opacity;
    this.states.set(id, { status: visible ? "loading" : "off", opacity });
    this.emit();
    if (!visible) return;
    const controller = new AbortController();
    this.controllers.set(id, controller);
    try {
      const handle = await this.factory(id, controller.signal);
      if (this.disposed || this.generations.get(id) !== generation) {
        handle.dispose();
        return;
      }
      const latestOpacity = this.snapshot(id).opacity;
      handle.setOpacity(latestOpacity);
      this.handles.set(id, handle);
      this.states.set(id, { status: "on", opacity: latestOpacity });
    } catch (error) {
      if (this.generations.get(id) === generation && !this.disposed)
        this.states.set(id, {
          status: "error",
          opacity,
          error: error instanceof Error ? error.message : "图层加载失败",
        });
    }
    this.emit();
  }
  setOpacity(id: string, value: number) {
    if (!Number.isFinite(value) || value < 0 || value > 1)
      throw new Error("透明度应为 0–1");
    this.states.set(id, { ...this.snapshot(id), opacity: value });
    this.handles.get(id)?.setOpacity(value);
    this.emit();
  }
  async setTime(time: string) {
    await Promise.all(
      [...this.handles.values()].map((handle) => handle.setTime(time)),
    );
  }
  dispose() {
    this.disposed = true;
    this.controllers.forEach((c) => c.abort());
    this.handles.forEach((h) => h.dispose());
    this.handles.clear();
    this.controllers.clear();
    this.states.clear();
    this.emit();
    this.listeners.clear();
  }
}
export interface MapFacade {
  flyTo(lon: number, lat: number, height?: number): void;
  zoom(factor: number): void;
  north(): void;
  setMode(mode: "2d" | "3d"): void;
}
export interface PlatformContext {
  apiVersion: string;
  scene: { id: string; center: [number, number] };
  routes: {
    register(value: import("./extensions").RouteExtension): () => void;
  };
  widgets: {
    register(value: import("./extensions").WidgetExtension): () => void;
  };
  stationProviders: {
    register(
      value: import("./extensions").StationProviderDescriptor,
      provide: (query: {
        sceneId: string;
        time: string;
        signal: AbortSignal;
      }) => Promise<import("@dtv/contracts").DataFrame>,
    ): () => void;
  };
  data: {
    read(
      productId: string,
      time: string,
      signal?: AbortSignal,
    ): Promise<import("@dtv/contracts").DataFrame>;
  };
  map: MapFacade;
  layers: { register(layer: LayerDescriptor): () => void };
  slots: { register(id: string, value: unknown): () => void };
  events: { emit(name: string, payload: unknown): void };
}
export interface PlatformPlugin {
  manifest: { id: string; version: string; coreApi: number };
  activate(ctx: PlatformContext): Promise<() => void | Promise<void>>;
}
export class PluginManager {
  private installing = new Set<string>();
  private pending = new Map<string, Promise<void>>();
  private cancelled = new Set<string>();
  private installed = new Map<string, () => void | Promise<void>>();
  constructor(private ctx: PlatformContext) {}
  ids() {
    return [...this.installed.keys()];
  }
  async install(plugin: PlatformPlugin) {
    if (plugin.manifest.coreApi !== Number(this.ctx.apiVersion.split(".")[0]))
      throw new Error("SDK 版本不兼容");
    if (
      this.installed.has(plugin.manifest.id) ||
      this.installing.has(plugin.manifest.id)
    )
      throw new Error("插件已安装");
    const id = plugin.manifest.id;
    this.installing.add(id);
    const task = (async () => {
      const cleanup = await plugin.activate(this.ctx);
      if (this.cancelled.has(id)) await cleanup();
      else this.installed.set(id, cleanup);
    })();
    this.pending.set(id, task);
    try {
      await task;
    } finally {
      this.installing.delete(id);
      this.cancelled.delete(id);
      this.pending.delete(id);
    }
  }

  async uninstall(id: string) {
    const task = this.pending.get(id);
    if (task) {
      this.cancelled.add(id);
      await task;
    }
    await this.installed.get(id)?.();
    this.installed.delete(id);
  }
}

export interface CruiseProgress {
  index: number;
  phase: "transition" | "orbit";
  state: "playing" | "paused" | "stopped" | "complete";
  fraction: number;
}
export interface CruiseController {
  pause(): void;
  resume(): void;
  /** 跳转到连续路径进度；整数落在节点起点，小数落在节点阶段内部。 */
  seek(position: number): void;
  stop(): void;
}
export interface MapFacade {
  /** 在地图场景中切换 Cesium 雨、雪和雾效果。 */
  setEnvironment?(environment: "none" | "rain" | "snow" | "fog"): void;
  showCruisePath?(points: import("@dtv/contracts").CruisePoint[], routeHeightM?: number): () => void;
  clearDeviceAlert?(): void;
  showDeviceAlert?(device: { name: string; lon: number; lat: number; alert: string | null }): void;
  tilt?(): void;
  rotate?(): void;
  captureView?(): import("@dtv/contracts").CameraView;
  restoreView?(view: import("@dtv/contracts").CameraView): void;
  beginMeasure?(
    kind: "distance" | "area",
    onUpdate: (
      points: import("@dtv/contracts").Coordinate[],
      done: boolean,
    ) => void,
  ): () => void;
  pickCoordinate?(
    callback: (lon: number, lat: number, height: number) => void,
  ): () => void;
  startCruise?(
    points: import("@dtv/contracts").CruisePoint[],
    onProgress: (progress: CruiseProgress) => void,
    defaultSpeedMps?: number,
    routeHeightM?: number,
  ): CruiseController;
  placeModel?(
    url: string,
    lon: number,
    lat: number,
    height: number,
    scale: number,
    heading: number,
  ): () => void;
  /** 在当前场景中心开关街谷流场演示。关闭时移除白膜和粒子。 */
  showFlowDemo?(enabled: boolean): void;
  /** 切换本地生成、明确标为 Mock 的气象专题地图演示。 */
  showWeatherDemo?(topic: import("@dtv/contracts").MockWeatherTopic | null, validTime?: string): void;
}

export * from "./extensions";
