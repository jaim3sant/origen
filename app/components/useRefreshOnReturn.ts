"use client";
import { useEffect, useRef } from 'react';
// No interval: lists already refresh after each user action. Only reload on return.
export function useRefreshOnReturn(refresh: () => Promise<unknown>, enabled: boolean) {
 const latest = useRef(refresh);
 latest.current = refresh;
 useEffect(() => {
  if (!enabled) return;
  let timer: ReturnType<typeof setTimeout> | undefined, running = false, stopped = false, last = 0;
  const resume = () => {
   if (document.visibilityState === 'hidden') { clearTimeout(timer); return; }
   clearTimeout(timer);
   timer = setTimeout(async () => {
    if (stopped || running || document.visibilityState === 'hidden' || Date.now() - last < 2000) return;
    running = true; last = Date.now();
    try { await latest.current(); } catch { /* Existing panel retains its previous data. */ }
    finally { running = false; }
   }, 250);
  };
  window.addEventListener('focus', resume); document.addEventListener('visibilitychange', resume);
  return () => { stopped = true; clearTimeout(timer); window.removeEventListener('focus', resume); document.removeEventListener('visibilitychange', resume); };
 }, [enabled]);
}
