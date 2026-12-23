/** 公开的本地边界资源由预览、相机、图层与蒙版共用；各调用独立取消。 */
interface Entry {
  controller: AbortController;
  promise: Promise<unknown>;
  users: number;
  settled: boolean;
}
const resources = new Map<string, Entry>();

export function loadBoundaryResource(url: string, signal: AbortSignal): Promise<unknown> {
  if (signal.aborted) return Promise.reject(new DOMException("加载已取消", "AbortError"));
  let entry = resources.get(url);
  if (!entry) {
    const controller = new AbortController();
    const created: Entry = { controller, promise: Promise.resolve(), users: 0, settled: false };
    created.promise = fetch(url, { signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error("行政边界数据加载失败");
      return response.json() as Promise<unknown>;
    }).then((data) => {
      created.settled = true;
      for (const [key, cached] of resources) {
        if (resources.size <= 16) break;
        if (cached.settled && !cached.users) resources.delete(key);
      }
      return data;
    }, (error: unknown) => {
      created.settled = true;
      if (resources.get(url) === created) resources.delete(url);
      throw error;
    });
    resources.set(url, created);
    entry = created;
  }
  const shared = entry;
  shared.users++;
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (action: () => void) => {
      if (done) return;
      done = true;
      signal.removeEventListener("abort", abort);
      shared.users--;
      if (!shared.users && !shared.settled) {
        if (resources.get(url) === shared) resources.delete(url);
        shared.controller.abort();
      }
      action();
    };
    const abort = () => finish(() => reject(new DOMException("加载已取消", "AbortError")));
    signal.addEventListener("abort", abort, { once: true });
    shared.promise.then(
      (data) => finish(() => resolve(data)),
      (error: unknown) => finish(() => reject(error)),
    );
  });
}
