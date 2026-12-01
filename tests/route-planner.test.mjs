import test from 'node:test';import assert from 'node:assert/strict';
import {proposeRoutes,defaultProfile,detectZone} from '../lib/route-planner.ts';
const drivers=[{id:1,name:'A',status:'active',session_revision:'a'},{id:2,name:'B',status:'active',session_revision:'b'},{id:3,name:'C',status:'inactive',session_revision:'c'}];
const guide=(id,time='08:00',address='Samborondón')=>({id,guide_code:'G'+id,company:'A',delivery_point:'Tienda',delivery_address:address,boxes:2,scheduled_at:'2030-12-30T'+time,status:'Solicitada',updated_at:1});
test('bulk allocation preserves each guide once and balances active drivers, without colliding hours',()=>{const gs=Array.from({length:20},(_,i)=>guide(i+1,`${String(6+Math.floor(i/2)).padStart(2,'0')}:00`));const result=proposeRoutes(gs,drivers,[],[],[1,2,3]);assert.equal(result.exceptions.length,0);assert.equal(result.routes.flatMap(r=>r.stops).length,20);assert.deepEqual(result.routes.map(r=>r.stops.length),[10,10]);assert.ok(result.routes.every(r=>r.driverId!==3));});
test('unknown addresses stay pending; unknown box counts can be assigned without a capacity rule',()=>{const g=guide(1,'08:00','Una calle desconocida');assert.equal(detectZone(g),'Por ubicar');const result=proposeRoutes([g,{...guide(2),boxes:0}],drivers,[],[],[1]);assert.equal(result.exceptions.length,1);assert.equal(result.routes[0].stops[0].id,2);assert.equal(proposeRoutes([g],drivers,[],[],[1],{1:'Norte'}).routes[0].zone,'Norte');});
test('availability, zone rules, daily load and existing assignments constrain proposals',()=>{const p={...defaultProfile(1),maxBoxes:2,maxStops:1,zones:['Samborondón']};const initial=proposeRoutes([guide(1)],drivers,[p],[],[1]);const next=proposeRoutes([guide(1),guide(2,'09:00')],drivers,[p],initial.routes,[1]);assert.equal(next.routes.length,0);assert.equal(next.exceptions.length,1);assert.equal(proposeRoutes([guide(3)],drivers,[{...p,days:[]}],[],[1]).exceptions.length,1);assert.equal(proposeRoutes([guide(4,'08:00','Alborada')],drivers,[p],[],[1]).exceptions.length,1)});

test('one hundred weekly deliveries are distributed in bulk across two drivers without duplicates',()=>{
 const gs=Array.from({length:100},(_,i)=>{const day=new Date('2030-12-30T12:00Z');day.setUTCDate(day.getUTCDate()+Math.floor(i/20));return {...guide(i+1,`${String(6+Math.floor((i%20)/2)).padStart(2,'0')}:00`),scheduled_at:day.toISOString().slice(0,10)+'T'+String(6+Math.floor((i%20)/2)).padStart(2,'0')+':00'}});
 const p=proposeRoutes(gs,drivers,[],[],[1,2]);assert.equal(p.exceptions.length,0);const ids=p.routes.flatMap(r=>r.stops.map(s=>s.id));assert.equal(ids.length,100);assert.equal(new Set(ids).size,100);
});

test('cancelled assignments free their hour and daily capacity',()=>{
 const first=guide(1);const saved=proposeRoutes([first],drivers,[],[],[1]).routes;
 const result=proposeRoutes([{...first,status:'Cancelada'},guide(2)],drivers,[{...defaultProfile(1),maxStops:1,maxBoxes:2}],saved,[1]);
 assert.equal(result.routes.flatMap(r=>r.stops).length,1);assert.equal(result.exceptions.length,0);
});
test('rescheduled assignments reserve their current hour rather than an obsolete hour',()=>{
 const first=guide(1);const saved=proposeRoutes([first],drivers,[],[],[1]).routes;
 const result=proposeRoutes([{...first,scheduled_at:'2030-12-30T09:00',updated_at:2},guide(2,'09:00'),guide(3,'08:00')],drivers,[],saved,[1]);
 assert.deepEqual(result.routes.flatMap(r=>r.stops.map(s=>s.id)),[3]);assert.equal(result.exceptions[0].guide.id,2);
});
test('capacity uses current box counts of assignments after guide edits',()=>{
 const first=guide(1);const saved=proposeRoutes([first],drivers,[],[],[1]).routes;
 const result=proposeRoutes([{...first,boxes:8,updated_at:2},guide(2,'09:00')],drivers,[{...defaultProfile(1),maxBoxes:9}],saved,[1]);
 assert.equal(result.routes.length,0);assert.equal(result.exceptions.length,1);
});
test('two drivers cannot receive the same physical vehicle at the same hour',()=>{
 const profiles=[{...defaultProfile(1),vehicle:'ABC-123'},{...defaultProfile(2),vehicle:'abc 123'}];
 const result=proposeRoutes([guide(1),guide(2)],drivers,profiles,[],[1,2]);assert.equal(result.routes.flatMap(r=>r.stops).length,1);assert.equal(result.exceptions.length,1);
});
