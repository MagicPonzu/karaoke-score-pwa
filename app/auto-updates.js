// 自動取得・適用は、未保存の入力や写真読み取りを中断しない。
export function startAutoUpdates({
  updates,
  canApply,
  onIdle = () => {},
  window,
  document,
  now = Date.now,
  interval = setInterval,
  cancel = clearInterval,
  checkEveryMs = 5 * 60 * 1000,
}) {
  let lastCheck = -Infinity;
  let applying = false;
  let stopped = false;
  const idle = () => {
    if (stopped || document.hidden) return;
    onIdle();
    const state = updates.state;
    if (!state.waiting) {
      applying = false;
      return;
    }
    if (applying || state.cleaning || !canApply()) return;
    applying = true; // apply()内の通知で再入しない。
    try {
      updates.apply(canApply);
    } catch {
      applying = false;
    }
  };
  const check = () => {
    if (stopped || document.hidden || window.navigator?.onLine === false)
      return;
    const state = updates.state;
    if (state.preparing || state.checking || now() - lastCheck < checkEveryMs)
      return;
    lastCheck = now();
    Promise.resolve()
      .then(() => updates.check())
      .catch(() => {})
      .finally(idle);
  };
  const resume = () => {
    idle();
    check();
  };
  const unsubscribe = updates.subscribe(idle);
  const timer = interval(resume, 2000);
  window.addEventListener("online", resume);
  window.addEventListener("focus", resume);
  window.addEventListener("pageshow", resume);
  document.addEventListener("visibilitychange", resume);
  resume();
  return () => {
    stopped = true;
    cancel(timer);
    unsubscribe();
    window.removeEventListener("online", resume);
    window.removeEventListener("focus", resume);
    window.removeEventListener("pageshow", resume);
    document.removeEventListener("visibilitychange", resume);
  };
}
