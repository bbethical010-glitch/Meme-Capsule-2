// Schedule from completion, never from a response-dependent React effect.
// Zero interval means one initial load (or one explicitly requested refresh).
export function pollWhileVisible(
  intervalMs: number,
  load: (signal: AbortSignal) => Promise<void | "stop">,
) {
  let stopped = false;
  let timer: number | undefined;
  let current: AbortController | undefined;
  let failures = 0;

  async function run() {
    if (stopped || document.hidden || current) return;
    const controller = new AbortController();
    current = controller;
    let delay = intervalMs;
    try {
      const outcome = await load(controller.signal);
      if (controller.signal.aborted) return;
      if (outcome === "stop") { stop(); return; }
      failures = 0;
    } catch {
      if (controller.signal.aborted) return;
      delay = Math.max(intervalMs, Math.min(120000, 5000 * 2 ** failures++));
    } finally {
      if (current === controller) current = undefined;
    }
    if (!intervalMs) { stop(); return; }
    if (!stopped && !document.hidden) timer = window.setTimeout(run, delay);
  }

  function cancel() {
    window.clearTimeout(timer);
    current?.abort();
    current = undefined;
  }
  function visibilityChanged() {
    if (document.hidden) cancel();
    else if (!current) {
      window.clearTimeout(timer);
      void run();
    }
  }
  function stop() {
    stopped = true;
    cancel();
    document.removeEventListener("visibilitychange", visibilityChanged);
  }
  document.addEventListener("visibilitychange", visibilityChanged);
  // Let teardown cancel React StrictMode's first mount before any network I/O.
  timer = window.setTimeout(run, 0);
  return stop;
}
