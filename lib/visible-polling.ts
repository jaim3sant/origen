// Screen refresh only: this scheduler never performs writes or Sheets recovery.
export const ALERT_REFRESH_MS = 5 * 60 * 1000;
export function startVisiblePolling(task: () => Promise<void>, options: {
 interval?: number; initial?: boolean;
 environment?: { visible: () => boolean; now: () => number; setTimer: (fn: () => void, ms: number) => any; clearTimer: (id: any) => void; subscribe: (fn: () => void) => () => void };
} = {}) {
 const interval = options.interval ?? ALERT_REFRESH_MS;
 const env = options.environment ?? {
  visible: () => document.visibilityState !== 'hidden', now: () => Date.now(),
  setTimer: (fn: () => void, ms: number) => window.setTimeout(fn, ms), clearTimer: (id: number) => window.clearTimeout(id),
  subscribe: (fn: () => void) => { window.addEventListener('focus', fn); document.addEventListener('visibilitychange', fn); return () => { window.removeEventListener('focus', fn); document.removeEventListener('visibilitychange', fn); }; },
 };
 let stopped = false, running = false, dirty = false, failures = 0, timer: any, nextAllowed = 0;
 function clear() { if (timer !== undefined) env.clearTimer(timer); timer = undefined; }
 function schedule(ms: number) { clear(); if (!stopped && env.visible()) timer = env.setTimer(() => { void refresh(); }, ms); }
 async function refresh(force = false) {
  if (stopped) return;
  if (force) dirty = true;
  if (!env.visible()) { clear(); return; }
  if (running) return;
  if (!dirty && env.now() < nextAllowed) { if (timer === undefined) schedule(Math.max(interval, nextAllowed - env.now())); return; }
  clear(); running = true; dirty = false;
  try { await task(); failures = 0; }
  catch { failures = Math.min(failures + 1, 3); }
  finally {
   running = false;
   if (!stopped) {
    const delay = interval * Math.pow(2, failures);
    nextAllowed = env.now() + (failures ? delay : 2000);
    if (dirty && env.visible()) void refresh(true);
    else schedule(delay);
   }
  }
 }
 const unsubscribe = env.subscribe(() => { if (!env.visible()) clear(); else void refresh(); });
 if (options.initial !== false) void refresh();
 return { refresh: () => refresh(true), stop: () => { stopped = true; clear(); unsubscribe(); } };
}
