import { UiButton, UiInput, UiSelect } from "../ui/controls";
import { InputNumber, message, Popconfirm, Slider, Switch, Upload } from "antd";
import { useEffect, useRef, useState } from "react";
import { Icon } from "../Icon";
import type { CruiseController, CruiseProgress, MapFacade } from "@dtv/sdk";
import { movePoint, parseCruisePlanFile, validatePlan, type CruisePoint } from "@dtv/contracts";
import { download, type Business } from "./useBusiness";
import { Modal } from "./Modal";
import { readFile } from "./files";
import { createId } from "../id";
export function CruisePanel({
  business,
  map,
  onImmersiveChange,
}: {
  business: Business;
  map: MapFacade | null;
  onImmersiveChange?: (immersive: boolean) => void;
}) {
  const { data, update } = business;
  const [selected, setSelected] = useState(data.plans[0]?.id ?? ""),
    [pointId, setPointId] = useState(""),
    [picker, setPicker] = useState(false),
    [mapPicking, setMapPicking] = useState(false),
    [dragPointId, setDragPointId] = useState(""),
    [error, setError] = useState(""),
    [progress, setProgress] = useState<CruiseProgress | null>(null),
    [routeVisible, setRouteVisible] = useState(true);
  const controller = useRef<CruiseController | null>(null),
    cancelPick = useRef<(() => void) | null>(null);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  useEffect(() => {
    // 服务端方案异步到达后选中首个有效方案，避免列表已显示而编辑区仍为空。
    if (data.plans.length && !data.plans.some((item) => item.id === selected))
      setSelected(data.plans[0].id);
  }, [data.plans, selected]);
  function cancelSelection() {
    // 结束地图拾取并清理回调，避免面板关闭后残留一次性地图事件。
    cancelPick.current?.();
    cancelPick.current = null;
    setMapPicking(false);
    setPicker(false);
  }
  useEffect(() => {
    cancelSelection();
  }, [selected]);
  const plan = data.plans.find((p) => p.id === selected),
    point = plan?.points.find((p) => p.id === pointId) ?? plan?.points[0];
  useEffect(
    () => map?.showCruisePath?.(routeVisible ? (plan?.points ?? []) : [], plan?.routeHeightM ?? 500),
    [map, plan, routeVisible],
  );
  const running = progress?.state === "playing" || progress?.state === "paused";
  useEffect(() => {
    onImmersiveChange?.(running);
    return () => onImmersiveChange?.(false);
  }, [onImmersiveChange, running]);
  useEffect(
    () => () => {
      controller.current?.stop();
      cancelPick.current?.();
    },
    [],
  );
  useEffect(() => {
    if (!map?.placeModel || !plan) return;
    let disposed = false;
    const cleanups: (() => void)[] = [];
    for (const point of plan.points) {
      const asset = data.assets.find((a) => a.id === point.modelId);
      if (
        !asset ||
        data.stations.some(
          (s) =>
            s.modelId === asset.id &&
            s.lon === point.lon &&
            s.lat === point.lat,
        )
      )
        continue;
      void readFile(business.sceneId, asset.blobId)
        .then((blob) => {
          if (disposed) return;
          const url = URL.createObjectURL(blob);
          const remove = map.placeModel?.(
            url,
            point.lon,
            point.lat,
            point.height,
            asset.scale ?? 1,
            asset.heading ?? 0,
          );
          cleanups.push(() => {
            remove?.();
            URL.revokeObjectURL(url);
          });
        })
        .catch((e) => setError(e.message));
    }
    return () => {
      disposed = true;
      cleanups.forEach((fn) => fn());
    };
  }, [map, plan, data.assets, data.stations, business.sceneId]);
  function edit(
    change: (old: NonNullable<typeof plan>) => NonNullable<typeof plan>,
  ) {
    // 漫游运行期间冻结方案修改；任何编辑均标记为未发布保存状态。
    if (!plan || running) return;
    update((old) => ({
      ...old,
      plans: old.plans.map((p) =>
        p.id === plan.id ? { ...change(p), saved: false } : p,
      ),
    }));
  }
  function add(
    name: string,
    lon: number,
    lat: number,
    height: number,
    modelId?: string,
    bookmarkId?: string,
  ) {
    const p: CruisePoint = {
      id: createId(),
      name,
      lon,
      lat,
      height,
      duration: 10,
      transition: 2,
      direction: 1,
      loops: 1,
      radius: 2000,
      pitch: -20,
      modelId,
      bookmarkId,
      angle: 360,
      flightHeight: 3000,
      curve: "smooth",
    };
    edit((old) => ({ ...old, points: [...old.points, p] }));
    setPointId(p.id);
    setPicker(false);
  }
  function start() {
    // 启动前由共享契约校验路径，进度控制器负责播放、暂停和停止生命周期。
    try {
      if (!plan?.saved) throw new Error("请先保存方案再开始漫游");
      validatePlan(plan);
      if (!map?.startCruise) throw new Error("地图尚未就绪");
      controller.current = map.startCruise(
        plan.points.map((p) => ({
          ...p,
          view: p.bookmarkId ? data.bookmarks.find((b) => b.id === p.bookmarkId)?.view : undefined,
        })),
        setProgress,
        plan.speedMps ?? 130,
        plan.routeHeightM ?? 500,
      );
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <>
      <section className="cruise-library panel" hidden={running}>
        <div className="panel-heading">
          <strong>漫游方案</strong>
          <span>{data.plans.length} 个</span>
        </div>
        <div className="panel-body">
          <div className="cruise-library-actions">
          <UiButton
            className="primary"
            disabled={!business.canWrite}
            onClick={async () => {
              if (!business.canWrite) {
                setError(business.error || "服务端资料仍在加载，请稍后再新建方案");
                return;
              }
              cancelSelection();
              controller.current?.stop();
              const id = createId();
              const pendingSave = update((old) => ({
                ...old,
                plans: [
                  ...old.plans,
                  { id, name: "新建漫游方案", points: [], saved: false, speedMps: 130, routeHeightM: 500 },
                ],
              }));
              // update 已同步加入新方案，立即切换编辑对象，避免保存期间仍编辑上一方案。
              setSelected(id);
              setProgress(null);
              const saved = await pendingSave;
              if (!saved) {
                setError(business.error || "新建方案未保存，请检查服务端资料状态后重试");
                return;
              }
              setError("");
            }}
          >
            新建方案
          </UiButton>
          <Upload
            accept=".json,application/json"
            showUploadList={false}
            disabled={!business.canWrite || running}
            beforeUpload={async (file) => {
              try {
                if (file.size > 256 * 1024) throw new Error("巡航方案文件不能超过256KB");
                const imported = parseCruisePlanFile(JSON.parse(await file.text()), business.sceneId);
                if (imported.points.some((p) => p.modelId && !data.assets.some((a) => a.id === p.modelId && a.kind === "model")))
                  throw new Error("方案引用的模型在当前地区不存在");
                if (imported.points.some((p) => p.bookmarkId && !data.bookmarks.some((b) => b.id === p.bookmarkId)))
                  throw new Error("方案引用的视角在当前地区不存在");
                const id = createId();
                const saved = await update((old) => ({
                  ...old,
                  plans: [...old.plans, { ...imported, id, saved: true,
                    points: imported.points.map((p) => ({ ...p, id: createId() })) }],
                }));
                if (!saved) throw new Error("服务端保存失败，请检查当前会话后重试");
                setSelected(id);
                setError("");
                message.success("漫游方案导入成功");
              } catch (e) {
                const reason = e instanceof Error ? e.message : "文件格式错误";
                setError(`导入失败：${reason}`);
                message.error(`导入失败：${reason}`);
              }
              return false;
            }}
          >
            <UiButton disabled={!business.canWrite || running}>导入方案</UiButton>
          </Upload>
          </div>
          {!business.canWrite && (
            <p role="status" className="muted">
              {business.error || business.status}
            </p>
          )}
          {data.plans.map((p) => (
            <UiButton
              key={p.id}
              className={`catalog-card ${p.id === selected ? "active" : ""}`}
              onClick={() => {
                cancelSelection();
                controller.current?.stop();
                setSelected(p.id);
                setPointId("");
                setProgress(null);
              }}
            >
              <strong>{p.name}</strong>
              <small>
                {p.points.length} 个节点 · {p.saved ? "已保存" : "编辑中"}
              </small>
            </UiButton>
          ))}
          <p className="data-disclaimer">
            本地演示方案，按地区保存。拖拽地图会停止正在运行的相机巡航。
          </p>
        </div>
      </section>
      <section className="cruise-editor panel" hidden={running}>
        <div className="panel-heading">
          <strong>漫游方案</strong>
          <span>
            {running
              ? progress?.state === "paused"
                ? "已暂停"
                : "漫游中"
              : plan?.saved
                ? "已保存"
                : "编辑中"}
          </span>
        </div>
        <div className="panel-body">
          <section className="cruise-bookmark-section">
            <h3>历史书签</h3>
            <div className="cruise-bookmark-row">
              <div className="bookmark-chips">
                {data.bookmarks.map((b) => (
                  <UiButton key={b.id} onClick={() => map?.restoreView?.(b.view)}>
                    {b.name}
                  </UiButton>
                ))}
              </div>
              <UiButton
                size="small"
                onClick={() => {
                  const view = map?.captureView?.();
                  if (view)
                    update((old) => ({
                      ...old,
                      bookmarks: [
                        ...old.bookmarks,
                        {
                          id: createId(),
                          name: `漫游镜头 ${old.bookmarks.length + 1}`,
                          view,
                        },
                      ],
                    }));
                }}
              >
                保存视角
              </UiButton>
            </div>
          </section>
          {plan ? (
            <>
              <fieldset className="cruise-settings" disabled={running}>
                <section className="cruise-block cruise-block--plan">
                  <h3>方案设置</h3>
                  <label className="cruise-name-control">
                    漫游方案名称
                    <UiInput
                      maxLength={80}
                      value={plan.name}
                      onChange={(e) =>
                        edit((p) => ({ ...p, name: e.target.value }))
                      }
                    />
                  </label>
                  <div className="cruise-settings-grid">
                    <label>
                      漫游速度 (m/s)
                      <InputNumber
                        aria-label="默认漫游速度（米/秒）"
                        min={10}
                        max={1000}
                        step={10}
                        value={plan.speedMps ?? 130}
                        onChange={(value) => {
                          if (value !== null)
                            edit((old) => ({ ...old, speedMps: value }));
                        }}
                      />
                    </label>
                    <label>
                      线路离地高度 (m)
                      <InputNumber
                        aria-label="漫游线路离地高度（米）"
                        min={0}
                        max={10000}
                        step={100}
                        value={plan.routeHeightM ?? 500}
                        onChange={(value) => {
                          if (value !== null)
                            edit((old) => ({ ...old, routeHeightM: value }));
                        }}
                      />
                    </label>
                  </div>
                </section>
                <section className="cruise-block cruise-block--sequence">
                  <div className="cruise-block__header">
                    <h3>点位序列</h3>
                    <UiButton
                      size="small"
                      className="cruise-route-toggle"
                      aria-pressed={routeVisible}
                      onClick={() => setRouteVisible((visible) => !visible)}
                    >
                      {routeVisible ? "隐藏线路" : "显示线路"}
                    </UiButton>
                  </div>
                  <div className="cruise-point-grid">
                {plan.points.map((p, i) => (
                  <div
                    key={p.id}
                    className={`cruise-point ${point?.id === p.id ? "active" : ""} ${dragPointId === p.id ? "dragging" : ""}`}
                    draggable={!running}
                    title="拖动调整点位顺序，也可使用上下按钮"
                    onDragStart={(event) => {
                      setDragPointId(p.id);
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("text/plain", p.id);
                    }}
                    onDragOver={(event) => {
                      if (!running && dragPointId && dragPointId !== p.id) {
                        event.preventDefault();
                        event.dataTransfer.dropEffect = "move";
                      }
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      const fromId = event.dataTransfer.getData("text/plain");
                      const from = plan.points.findIndex((item) => item.id === fromId);
                      if (!running && from >= 0 && from !== i)
                        edit((old) => ({ ...old, points: movePoint(old.points, from, i) }));
                      setDragPointId("");
                    }}
                    onDragEnd={() => setDragPointId("")}
                  >
                    <UiButton
                      className="cruise-point__select"
                      onClick={() => {
                        setPointId(p.id);
                        map?.flyTo(p.lon, p.lat, 10000);
                      }}
                    >
                      <span className="cruise-point__index">
                        {String(i + 1).padStart(2, "0")}
                      </span>
                      <span className="cruise-point__name">{p.name}</span>
                    </UiButton>
                    <div className="cruise-point__tools">
                      <span className="cruise-drag-handle" aria-hidden="true">⋮⋮</span>
                      <UiButton
                        size="small"
                        aria-label={`上移节点${i + 1}`}
                        disabled={i === 0}
                        onClick={() =>
                          edit((old) => ({
                            ...old,
                            points: movePoint(old.points, i, i - 1),
                          }))
                        }
                      >
                        <Icon name="up" size={16} />
                      </UiButton>
                      <UiButton
                        size="small"
                        aria-label={`下移节点${i + 1}`}
                        disabled={i === plan.points.length - 1}
                        onClick={() =>
                          edit((old) => ({
                            ...old,
                            points: movePoint(old.points, i, i + 1),
                          }))
                        }
                      >
                        <Icon name="down" size={16} />
                      </UiButton>
                      <Popconfirm
                        title={`确认删除点位“${p.name}”吗？`}
                        description="删除后需要重新添加才能恢复。"
                        okText="确认删除"
                        cancelText="取消"
                        okButtonProps={{ danger: true }}
                        placement="topRight"
                        onConfirm={() =>
                          edit((old) => ({
                            ...old,
                            points: old.points.filter((x) => x.id !== p.id),
                          }))
                        }
                      >
                        <UiButton size="small" aria-label={`删除节点${i + 1}`}>
                          <Icon name="close" size={16} />
                        </UiButton>
                      </Popconfirm>
                    </div>
                  </div>
                ))}
                  </div>
                  <div className="cruise-point-actions tool-grid">
                  <UiButton
                    className={mapPicking ? "primary" : ""}
                    onClick={() => {
                      if (mapPicking) {
                        cancelSelection();
                        setError("已取消地图选点");
                        return;
                      }
                      cancelPick.current?.();
                      if (!map?.pickCoordinate) {
                        setError("地图尚未就绪，暂时无法选点");
                        return;
                      }
                      setError("请在地图单击选择巡航点");
                      cancelPick.current =
                        map.pickCoordinate((lon, lat, height) => {
                          cancelPick.current = null;
                          setMapPicking(false);
                          if (selectedRef.current !== plan.id) return;
                          add(
                            `地图点 ${plan.points.length + 1}`,
                            lon,
                            lat,
                            height,
                          );
                          setError("");
                        });
                      setMapPicking(true);
                    }}
                  >
                    {mapPicking ? "取消选点" : "地图选点"}
                  </UiButton>
                  <UiButton onClick={() => setPicker(true)}>从站点添加</UiButton>
                  </div>
                </section>
                {point && (
                  <section className="cruise-block cruise-block--point">
                    <h3 className="cruise-block__title">
                      当前点位视角
                      <span>{point.name}</span>
                    </h3>
                    <div className="cruise-orbit-toggle">
                      <span>开启环绕</span>
                      <Switch
                        aria-label="开启点位环绕"
                        checked={point.orbitEnabled ?? false}
                        onChange={(orbitEnabled) =>
                          edit((old) => ({
                            ...old,
                            points: old.points.map((p) =>
                              p.id === point.id ? { ...p, orbitEnabled } : p,
                            ),
                          }))
                        }
                      />
                    </div>
                    <div className="cruise-point-fields">
                      <div className="form-grid cruise-point-fields__grid">
                        <label>
                          镜头目标高程 (m)
                          <InputNumber
                            className="cruise-point-input"
                            value={point.height}
                            step={1}
                            onChange={(value) => {
                              if (value === null) return;
                              edit((old) => ({
                                ...old,
                                points: old.points.map((p) =>
                                  p.id === point.id ? { ...p, height: value } : p,
                                ),
                              }));
                            }}
                          />
                        </label>
                        <label>
                          俯仰角 (°)
                          <InputNumber
                            className="cruise-point-input"
                            value={point.pitch}
                            step={1}
                            onChange={(value) => {
                              if (value === null) return;
                              edit((old) => ({
                                ...old,
                                points: old.points.map((p) =>
                                  p.id === point.id ? { ...p, pitch: value } : p,
                                ),
                              }));
                            }}
                          />
                        </label>
                        <label>
                          转场时长 (秒)
                          <InputNumber
                            className="cruise-point-input"
                            min={0.1}
                            step={0.1}
                            value={point.transition}
                            onChange={(value) => {
                              if (value === null) return;
                              edit((old) => ({
                                ...old,
                                points: old.points.map((p) =>
                                  p.id === point.id
                                    ? { ...p, transition: value }
                                    : p,
                                ),
                              }));
                            }}
                          />
                        </label>
                        <label>
                          转场飞行高度 (m)
                          <InputNumber
                            className="cruise-point-input"
                            min={0}
                            max={100000}
                            step={100}
                            value={point.flightHeight ?? 3000}
                            onChange={(value) => {
                              if (value === null) return;
                              edit((old) => ({
                                ...old,
                                points: old.points.map((p) =>
                                  p.id === point.id
                                    ? { ...p, flightHeight: value }
                                    : p,
                                ),
                              }));
                            }}
                          />
                        </label>
                      </div>
                      {point.orbitEnabled && (
                        <div className="form-grid cruise-point-fields__grid cruise-point-fields__orbit">
                          <label>
                            环绕半径 (m)
                            <InputNumber
                              className="cruise-point-input"
                              min={1}
                              max={20000000}
                              value={point.radius}
                              onChange={(value) => {
                                if (value === null) return;
                                edit((old) => ({
                                  ...old,
                                  points: old.points.map((p) =>
                                    p.id === point.id ? { ...p, radius: value } : p,
                                  ),
                                }));
                              }}
                            />
                          </label>
                          <label>
                            环绕时长 (秒)
                            <InputNumber
                              className="cruise-point-input"
                              min={0.1}
                              step={0.1}
                              value={point.duration}
                              onChange={(value) => {
                                if (value === null) return;
                                edit((old) => ({
                                  ...old,
                                  points: old.points.map((p) =>
                                    p.id === point.id ? { ...p, duration: value } : p,
                                  ),
                                }));
                              }}
                            />
                          </label>
                          <label>
                            环绕角度 (°)
                            <InputNumber
                              className="cruise-point-input"
                              min={-360}
                              max={360}
                              value={point.angle ?? 360}
                              onChange={(value) => {
                                if (value === null) return;
                                edit((old) => ({
                                  ...old,
                                  points: old.points.map((p) =>
                                    p.id === point.id ? { ...p, angle: value } : p,
                                  ),
                                }));
                              }}
                            />
                          </label>
                          <label>
                            循环次数
                            <InputNumber
                              className="cruise-point-input"
                              min={1}
                              max={100}
                              step={1}
                              value={point.loops}
                              onChange={(value) => {
                                if (value === null) return;
                                edit((old) => ({
                                  ...old,
                                  points: old.points.map((p) =>
                                    p.id === point.id ? { ...p, loops: value } : p,
                                  ),
                                }));
                              }}
                            />
                          </label>
                        </div>
                      )}
                    </div>
                    <label className="cruise-point-select">
                      飞行曲线
                      <UiSelect
                        value={point.curve ?? "smooth"}
                        onChange={(e) =>
                          edit((old) => ({
                            ...old,
                            points: old.points.map((p) =>
                              p.id === point.id
                                ? {
                                    ...p,
                                    curve: e.target.value as
                                      | "smooth"
                                      | "linear",
                                  }
                                : p,
                            ),
                          }))
                        }
                      >
                        <option value="smooth">平滑曲线(缓入缓出)</option>
                        <option value="linear">线性转场</option>
                      </UiSelect>
                    </label>
                    {point.orbitEnabled && (
                      <label className="cruise-point-select">
                        旋转方向
                        <UiSelect
                          value={point.direction}
                          onChange={(e) =>
                            edit((old) => ({
                              ...old,
                              points: old.points.map((p) =>
                                p.id === point.id
                                  ? {
                                      ...p,
                                      direction: Number(e.target.value) as 1 | -1,
                                    }
                                  : p,
                              ),
                            }))
                          }
                        >
                          <option value={1}>顺时针</option>
                          <option value={-1}>逆时针</option>
                        </UiSelect>
                      </label>
                    )}
                    <label className="cruise-point-select">
                      关联三维模型
                      <UiSelect
                        value={point.modelId ?? ""}
                        onChange={(e) =>
                          edit((old) => ({
                            ...old,
                            points: old.points.map((p) =>
                              p.id === point.id
                                ? { ...p, modelId: e.target.value || undefined }
                                : p,
                            ),
                          }))
                        }
                      >
                        <option value="">不绑定模型</option>
                        {data.assets
                          .filter((a) => a.kind === "model")
                          .map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                      </UiSelect>
                    </label>
                    <label className="cruise-point-select">
                      关联保存视角
                      <UiSelect
                        value={point.bookmarkId ?? ""}
                        onChange={(e) =>
                          edit((old) => ({
                            ...old,
                            points: old.points.map((p) =>
                              p.id === point.id
                                ? {
                                    ...p,
                                    bookmarkId: e.target.value || undefined,
                                  }
                                : p,
                            ),
                          }))
                        }
                      >
                        <option value="">使用当前点参数</option>
                        {data.bookmarks.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                      </UiSelect>
                    </label>
                  </section>
                )}
              </fieldset>
              <div className="tool-grid">
                <UiButton
                  className="primary"
                  disabled={running}
                  onClick={async () => {
                    try {
                      validatePlan(plan);
                      const saved = await update((old) => ({
                        ...old,
                        plans: old.plans.map((p) =>
                          p.id === plan.id ? { ...p, saved: true } : p,
                        ),
                      }));
                      if (!saved) {
                        const reason = business.error || "漫游方案保存失败，请检查网络后重试";
                        setError(reason);
                        message.error(reason);
                        return;
                      }
                      setError("");
                      message.success("漫游方案保存成功");
                    } catch (e) {
                      const reason = (e as Error).message;
                      setError(reason);
                      message.error(reason);
                    }
                  }}
                >
                  保存方案
                </UiButton>
                <UiButton disabled={running} onClick={start}>
                  开始漫游
                </UiButton>
              </div>
              <UiButton
                size="small"
                disabled={!plan.saved}
                onClick={() => download(
                  `${business.sceneId}-漫游方案.json`,
                  JSON.stringify({ format: "dtv-cruise-plan", version: 1, sceneId: business.sceneId, plan }, null, 2),
                  "application/json",
                )}
              >
                导出方案
              </UiButton>
              <Popconfirm
                title={`确认删除方案“${plan.name}”吗？`}
                description={`该方案的 ${plan.points.length} 个点位也会一并删除。`}
                okText="确认删除"
                cancelText="取消"
                okButtonProps={{ danger: true }}
                placement="topRight"
                onConfirm={() => {
                  update((old) => ({
                    ...old,
                    plans: old.plans.filter((p) => p.id !== plan.id),
                  }));
                  cancelSelection();
                  setSelected("");
                }}
              >
                <UiButton disabled={running}>删除方案</UiButton>
              </Popconfirm>
            </>
          ) : (
            <p className="empty-state">选择或新建漫游方案</p>
          )}
          {(error || business.error) && (
            <p role="status" className="error-text">
              {error || business.error}
            </p>
          )}
        </div>
      </section>
      <section className="cruise-playback panel">
        <strong>{plan?.name ?? "路径漫游"}</strong>
        <span>
          {progress
            ? `${progress.state === "playing" ? "自动漫游进行中" : progress.state === "paused" ? "已暂停" : progress.state === "complete" ? "漫游完成" : "已停止"} · 节点 ${progress.index + 1}/${plan?.points.length ?? 0} · ${progress.phase === "transition" ? "转场" : "环绕"} ${Math.round(progress.fraction * 100)}%`
            : "保存方案后开始漫游"}
        </span>
        <UiButton
          aria-label="上一巡航点"
          disabled={!running || !progress || progress.index <= 0}
          onClick={() => controller.current?.seek((progress?.index ?? 0) - 1)}
        >
          <Icon name="previous" size={18} />
        </UiButton>
        {running && (
          <>
            <UiButton
              className="primary"
              onClick={() =>
                progress?.state === "paused"
                  ? controller.current?.resume()
                  : controller.current?.pause()
              }
            >
              {progress?.state === "paused" ? "继续漫游" : "暂停漫游"}
            </UiButton>
            <UiButton onClick={() => controller.current?.stop()}>停止漫游</UiButton>
          </>
        )}
        {running && (
          <UiButton
            aria-pressed={routeVisible}
            onClick={() => setRouteVisible((visible) => !visible)}
          >
            {routeVisible ? "隐藏线路" : "显示线路"}
          </UiButton>
        )}
        <UiButton
          aria-label="下一巡航点"
          disabled={!running || !progress || !plan || progress.index >= plan.points.length - 1}
          onClick={() => controller.current?.seek((progress?.index ?? 0) + 1)}
        >
          <Icon name="next" size={18} />
        </UiButton>
        <Slider
          className="cruise-progress-slider"
          aria-label="漫游进度，可拖动到节点内阶段"
          min={0}
          max={Math.max(0, (plan?.points.length ?? 1) - 1)}
          step={0.01}
          disabled={!running || !progress || (plan?.points.length ?? 0) < 2}
          value={progress ? progress.index + progress.fraction : 0}
          marks={Object.fromEntries((plan?.points ?? []).map((point, index) => [index, `节点${index + 1}`]))}
          onChange={(value) => controller.current?.seek(Number(value))}
        />
      </section>
      {picker && (
        <Modal title="从站点添加" onClose={() => setPicker(false)}>
          {data.stations.map((s) => (
            <UiButton
              className="search-result"
              key={s.id}
              onClick={() =>
                add(s.name, s.lon, s.lat, s.elevationM, s.modelId, s.bookmarkId)
              }
            >
              添加 {s.name}
            </UiButton>
          ))}
        </Modal>
      )}
    </>
  );
}
