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

const updateMessage = (error, fallback) =>
  /[ぁ-んァ-ヶ一-龥]/.test(error?.message || "") ? error.message : fallback;

export function createUpdates({
  build = "",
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
  let cleaning = false;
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
    cleaning,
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
  const message = (event) => {
    if (event.data?.type === "REQUEST_CLIENT_BUILD")
      event.ports[0]?.postMessage({ build });
  };
  serviceWorker?.addEventListener?.("message", message);
  removers.push(() => serviceWorker?.removeEventListener?.("message", message));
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
  function ask(worker, message, timeout = readyTimeoutMs) {
    if (!worker || !Channel) return Promise.resolve(null);
    return new Promise((resolve) => {
      const channel = new Channel();
      const timer = setTimeout(() => finish(null), timeout);
      const finish = (value) => {
        clearTimeout(timer);
        channel.port1.onmessage = null;
        channel.port1.close();
        channel.port2.close();
        resolve(value);
      };
      channel.port1.onmessage = (event) => finish(event.data);
      try {
        worker.postMessage(message, [channel.port2]);
      } catch {
        finish(null);
      }
    });
  }
  async function cleanAssets() {
    if (cleaning) return { removed: 0, message: "資材を整理しています。" };
    cleaning = true;
    notify();
    let result;
    try {
      const value = await ensureRegistration();
      let info = await ask(value.active, "CHECK_READY");
      if (!build || !info?.ready || info.version !== build)
        result = { removed: 0, reason: "not-ready" };
      else
        result = (await ask(value.active, "PRUNE_ASSETS", 7000)) || {
          removed: 0,
          reason: "unavailable",
        };
    } catch {
      result = { removed: 0, reason: "unavailable" };
    } finally {
      cleaning = false;
      notify();
    }
    const reasons = {
      "not-ready": "現在の本体の準備が終わってから、もう一度お試しください。",
      "old-pages":
        "古い本体の画面が開いています。このアプリの他のタブや画面を閉じてから再試行してください。",
      "update-pending":
        "更新の準備中です。更新を適用してから整理してください。",
      unavailable:
        "この環境では資材を整理できませんでした。通常の保存は引き続き使えます。",
    };
    return {
      ...result,
      message:
        result.reason === "complete"
          ? result.removed
            ? result.removed + "世代分の古い資材を整理しました。"
            : "整理できる古い資材はありません。"
          : reasons[result.reason] || "資材を確認できませんでした。",
    };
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
      let info = await ask(
        value.active || value.waiting || installing,
        "CHECK_READY",
      );
      if (info?.ready === false && build && info.version === build) {
        preparation = "不足しているアプリ資材を取得しています。";
        notify();
        const repaired = await ask(
          value.active || value.waiting || installing,
          "REPAIR_ASSETS",
          installTimeoutMs,
        );
        if (repaired?.ready) info = repaired;
        else if (repaired?.reason === "new-version") {
          status =
            "新しい本体への更新が必要です。「更新を確認」を押してください。";
        }
      }
      ready = info?.ready === true;
      if (ready && build && info.version === build && !value.waiting)
        void cleanAssets();
      preparation = ready
        ? "オフライン準備済み"
        : "オフライン準備が必要です。設定から再試行してください。";
      if (value.waiting)
        status =
          "新しい本体の準備ができました。「更新を適用」を押してください。";
    } catch (error) {
      preparation = updateMessage(
        error,
        "本体の準備を完了できませんでした。通信を確認して再試行してください。保存済みの記録は変更していません。",
      );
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
      status = updateMessage(
        error,
        "更新を確認できませんでした。通信を確認してもう一度お試しください。保存済みの記録は変更していません。",
      );
    } finally {
      checking = false;
      notify();
    }
    return snapshot();
  }
  function apply(canApply = () => true) {
    if (cleaning) throw Error("資材の整理が終わるまでお待ちください。");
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
    cleanAssets,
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
