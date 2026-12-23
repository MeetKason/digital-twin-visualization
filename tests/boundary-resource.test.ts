import { afterEach, expect, test, vi } from "vitest";
import { loadBoundaryResource } from "../apps/web/src/boundaryResource";
afterEach(() => vi.unstubAllGlobals());
test("预览、相机和图层共用一次读取，取消一个调用不影响其他调用", async () => {
  let complete!: (response: Response) => void;
  const fetcher = vi.fn(() => new Promise<Response>((resolve) => { complete = resolve; }));
  vi.stubGlobal("fetch", fetcher);
  const first = new AbortController();
  const a = loadBoundaryResource("/shared-boundary", first.signal);
  const rejected = expect(a).rejects.toMatchObject({ name: "AbortError" });
  const b = loadBoundaryResource("/shared-boundary", new AbortController().signal);
  first.abort();
  complete(new Response(JSON.stringify({ features: [] })));
  await rejected;
  expect(await b).toEqual({ features: [] });
  expect(await loadBoundaryResource("/shared-boundary", new AbortController().signal)).toEqual({ features: [] });
  expect(fetcher).toHaveBeenCalledTimes(1);
});
test("失败不缓存，全部取消后可重新读取", async () => {
  const fetcher = vi.fn().mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(new Response("{}"));
  vi.stubGlobal("fetch", fetcher);
  await expect(loadBoundaryResource("/retry-boundary", new AbortController().signal)).rejects.toThrow("offline");
  expect(await loadBoundaryResource("/retry-boundary", new AbortController().signal)).toEqual({});
  expect(fetcher).toHaveBeenCalledTimes(2);
});
test("最后一个调用取消时终止底层请求，再次进入场景可重试", async () => {
  let networkSignal: AbortSignal | undefined;
  const fetcher = vi.fn((_url: string, options: RequestInit) => {
    networkSignal = options.signal as AbortSignal;
    return new Promise<Response>((_resolve, reject) => {
      networkSignal!.addEventListener("abort", () => reject(new DOMException("取消", "AbortError")));
    });
  });
  vi.stubGlobal("fetch", fetcher);
  const controller = new AbortController();
  const result = loadBoundaryResource("/cancel-boundary", controller.signal);
  const rejected = expect(result).rejects.toMatchObject({ name: "AbortError" });
  controller.abort();
  await rejected;
  expect(networkSignal?.aborted).toBe(true);
  fetcher.mockImplementationOnce(() => Promise.resolve(new Response("{}")));
  expect(await loadBoundaryResource("/cancel-boundary", new AbortController().signal)).toEqual({});
  expect(fetcher).toHaveBeenCalledTimes(2);
});
