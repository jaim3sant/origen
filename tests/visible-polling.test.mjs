import test from 'node:test';
import assert from 'node:assert/strict';
import { startVisiblePolling, ALERT_REFRESH_MS } from '../lib/visible-polling.ts';
function fixture(task) {
 let now=0, visible=true, listener, id=0;
 const timers=new Map();
 const polling=startVisiblePolling(task,{environment:{visible:()=>visible,now:()=>now,setTimer:(fn,ms)=>{timers.set(++id,{fn,at:now+ms});return id},clearTimer:id=>timers.delete(id),subscribe:fn=>{listener=fn;return()=>{listener=null}}}});
 const flush=async()=>{for(let i=0;i<8;i++) await Promise.resolve()};
 return {polling,flush,timers,event:()=>listener?.(),hide:()=>{visible=false;listener?.()},show:()=>{visible=true;listener?.()},advance:async ms=>{now+=ms;for(const [key,t] of [...timers])if(t.at<=now){timers.delete(key);t.fn()}await flush()}};
}
test('five minute polling, focus/visibility coalescing and full pause while hidden',async()=>{
 let calls=0;const f=fixture(async()=>{calls++});await f.flush();assert.equal(calls,1);
 f.event();f.event();await f.flush();await f.advance(2000);assert.equal(calls,1);
 await f.advance(ALERT_REFRESH_MS-2000);assert.equal(calls,2);
 f.hide();assert.equal(f.timers.size,0);await f.advance(ALERT_REFRESH_MS*2);assert.equal(calls,2);
 f.show();f.event();await f.flush();assert.equal(calls,3);
 f.polling.stop();assert.equal(f.timers.size,0);await f.advance(ALERT_REFRESH_MS);assert.equal(calls,3);
});
test('mutation refresh waits for an in-flight read then refreshes once with current data',async()=>{
 let finish,calls=0;const f=fixture(()=>{calls++;return calls===1?new Promise(r=>finish=r):Promise.resolve()});
 f.event();void f.polling.refresh();void f.polling.refresh();await f.flush();assert.equal(calls,1);
 finish();await f.flush();assert.equal(calls,2);f.polling.stop();
});
test('errors back off, resume cannot hammer a failing endpoint, explicit update can refresh',async()=>{
 let calls=0;const f=fixture(async()=>{calls++;throw Error('offline')});await f.flush();
 await f.advance(ALERT_REFRESH_MS);f.event();await f.flush();assert.equal(calls,1);
 await f.advance(ALERT_REFRESH_MS);assert.equal(calls,2);
 await f.advance(ALERT_REFRESH_MS*3);assert.equal(calls,2);
 await f.advance(ALERT_REFRESH_MS);assert.equal(calls,3);
 await f.polling.refresh();assert.equal(calls,4);f.polling.stop();
});
