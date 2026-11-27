// Service-worker lifecycle is independent of records, forms, and OCR recognition.
// This module never clears IndexedDB or activates a new worker automatically.
export function withTimeout(operation, milliseconds, message) {
  let timer;
  return Promise.race([
    Promise.resolve(operation),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error(message)), milliseconds);
    }),
  ]).finally(() => clearTimeout(timer));
}

export function createUpdates({
  serviceWorker = globalThis.navigator?.serviceWorker,
  fetcher = globalThis.fetch?.bind(globalThis),
  Channel = globalThis.MessageChannel,
  timeoutMs = 15000,
  installTimeoutMs = 120000,
  readyTimeoutMs = 10000,
} = {}) {
  let registration = null;
  let installedWorker = null;
  let preparing = false;
  let checking = false;
  let ready = false;
  let status = "更新を確認できます。";
  let preparation = "オフライン準備を確認しています。";
  let disposed = false;
  let prepareAttempt = 0;
  const subscribers = new Set();
  const observed = new Map();
  const removers = [];
  const snapshot = () => ({
    supported: !!serviceWorker,
    preparing,
    checking,
    ready,
    status,
    preparation,
    installing: !!registration?.installing,
    waiting: !!(
      registration?.waiting ||
      (serviceWorker?.controller && installedWorker?.state === "installed")
    ),
  });
  const notify = () => {
    if (!disposed) for (const listener of subscribers) listener(snapshot());
  };
  const bounded = (operation, message) =>
    withTimeout(operation, timeoutMs, message);

  function watchWorker(worker) {
    if (!worker || observed.has(worker)) return;
    let previous = worker.state;
    const changed = () => {
      const retired = previous === "activated";
      previous = worker.state;
      if (worker.state === "installed") {
        installedWorker = worker;
        status = serviceWorker.controller
          ? "新しい本体の準備ができました。「更新を適用」を押してください。"
          : "本体の準備ができました。";
      } else if (worker.state === "activated") {
        if (installedWorker === worker) installedWorker = null;
      } else if (worker.state === "redundant" && !retired) {
        status =
          "新しい本体を準備できませんでした。通信を確認して再試行してください。";
      }
      // The registration's waiting/installing properties settle with this event.
      queueMicrotask(notify);
    };
    worker.addEventListener("statechange", changed);
    observed.set(worker, () =>
      worker.removeEventListener("statechange", changed),
    );
  }
  function attach(value) {
    if (value === registration) return value;
    registration = value;
    if (value) {
      const found = () => {
        watchWorker(value.installing);
        status = "新しい本体を準備しています。完了すると適用できます。";
        notify();
      };
      value.addEventListener("updatefound", found);
      removers.push(() => value.removeEventListener("updatefound", found));
      watchWorker(value.installing);
      watchWorker(value.waiting);
    }
    return value;
  }
  async function ensureRegistration() {
    if (!serviceWorker)
      throw Error(
        "この環境では本体の準備・更新を利用できません。HTTPSで開いてください。",
      );
    if (registration) return registration;
    const existing = serviceWorker.getRegistration
      ? await bounded(
          serviceWorker.getRegistration(),
          "更新先の確認が終わりませんでした。もう一度お試しください。",
        )
      : null;
    return attach(
      existing ||
        (await bounded(
          serviceWorker.register("./sw.js"),
          "本体の登録が終わりませんでした。通信を確認して再試行してください。",
        )),
    );
  }
  function waitForInstall(worker) {
    if (!worker || ["installed", "activated"].includes(worker.state))
      return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () =>
          finish(
            Error(
              "本体の準備が終わりませんでした。通信を確認して再試行してください。",
            ),
          ),
        installTimeoutMs,
      );
      const changed = () => {
        if (["installed", "activated"].includes(worker.state)) finish();
        if (worker.state === "redundant")
          finish(Error("資材の準備に失敗しました。再試行してください。"));
      };
      const finish = (error) => {
        clearTimeout(timer);
        worker.removeEventListener("statechange", changed);
        error ? reject(error) : resolve();
      };
      worker.addEventListener("statechange", changed);
      changed(); // Handles installation completing before the listener was attached.
    });
  }
  function checkReady(worker) {
    if (!worker || !Channel) return Promise.resolve(false);
    return new Promise((resolve) => {
      const channel = new Channel();
      const finish = (value) => {
        clearTimeout(timer);
        channel.port1.onmessage = null;
        channel.port1.close();
        channel.port2.close();
        resolve(value);
      };
      const timer = setTimeout(() => finish(false), readyTimeoutMs);
      channel.port1.onmessage = (event) => finish(event.data?.ready === true);
      try {
        worker.postMessage("CHECK_READY", [channel.port2]);
      } catch {
        finish(false);
      }
    });
  }

  async function prepare() {
    if (preparing) return snapshot();
    const attempt = ++prepareAttempt;
    preparing = true;
    preparation =
      "アプリと文字読み取りの資材を準備中です。初回は通信が必要です。";
    notify();
    try {
      // Capacity is informative; failure must not prevent checking an existing offline copy.
      try {
        const info = await bounded(
          fetcher("./build-info.json").then((response) => {
            if (!response.ok) throw Error("容量情報を取得できませんでした。");
            return response.json();
          }),
          "容量情報を取得できませんでした。",
        );
        if (Number.isFinite(info.initialDownloadMiB)) {
          preparation = `準備中です。初回取得は約${info.initialDownloadMiB} MiBです。`;
          notify();
        }
      } catch {
        /* Existing offline assets may still be available. */
      }
      const value = await ensureRegistration();
      const installing = value.installing;
      await waitForInstall(installing);
      if (attempt !== prepareAttempt || disposed) return snapshot();
      ready = await checkReady(value.active || value.waiting || installing);
      preparation = ready
        ? "オフライン準備済み"
        : "オフライン準備が必要です。設定から再試行してください。";
      if (value.waiting)
        status =
          "新しい本体の準備ができました。「更新を適用」を押してください。";
    } catch (error) {
      preparation = error.message;
    } finally {
      if (attempt === prepareAttempt) {
        preparing = false;
        notify();
      }
    }
    return snapshot();
  }

  async function check() {
    if (checking) return snapshot();
    checking = true;
    status = "更新を確認しています…";
    notify();
    try {
      const value = await ensureRegistration();
      await bounded(
        value.update(),
        "更新の確認が終わりませんでした。通信を確認して再試行してください。",
      );
      watchWorker(value.installing);
      watchWorker(value.waiting);
      status = value.waiting
        ? "新しい本体の準備ができました。「更新を適用」を押してください。"
        : value.installing
          ? "新しい本体を準備しています。完了すると適用できます。"
          : "更新の確認が終わりました。現在適用できる更新はありません。";
    } catch (error) {
      status = error.message;
    } finally {
      checking = false;
      notify();
    }
    return snapshot();
  }
  function apply(canApply = () => true) {
    if (!canApply())
      throw Error("編集中・読み取り中・保存中は更新できません。");
    const worker =
      registration?.waiting ||
      (installedWorker?.state === "installed" ? installedWorker : null);
    if (!worker)
      throw Error(
        "適用できる更新はありません。「更新を確認」をお試しください。",
      );
    status = "更新を適用しています…";
    notify();
    worker.postMessage("ACTIVATE");
  }
  return {
    get state() {
      return snapshot();
    },
    subscribe(listener) {
      subscribers.add(listener);
      listener(snapshot());
      return () => subscribers.delete(listener);
    },
    prepare,
    check,
    apply,
    dispose() {
      disposed = true;
      prepareAttempt++;
      subscribers.clear();
      for (const remove of removers) remove();
      for (const remove of observed.values()) remove();
    },
  };
}

// The initial claim of a newly installed app does not reload the page.
// Subsequent controller changes reload only when editing/saving has finished.
export function createReloadGuard(serviceWorker, canReload, reload) {
  let seenController = !!serviceWorker?.controller;
  let pending = false;
  let reloading = false;
  const check = () => {
    if (pending && !reloading && canReload()) {
      reloading = true;
      reload();
    }
  };
  const changed = () => {
    if (seenController) pending = true;
    seenController = !!serviceWorker.controller;
    check();
  };
  serviceWorker?.addEventListener("controllerchange", changed);
  return {
    check,
    dispose: () =>
      serviceWorker?.removeEventListener("controllerchange", changed),
  };
}
