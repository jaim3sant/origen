"use client";
import { FormEvent, useEffect, useRef, useState } from "react";
type Driver={id:number;name:string;username:string;status:string;version:string};
const statusName:Record<string,string>={active:"Activo",inactive:"Inactivo",blocked:"Bloqueado"};
export default function AdminDrivers(){
 const [rows,setRows]=useState<Driver[]>([]),[editing,setEditing]=useState<Driver|null>(null);
 const [name,setName]=useState(""),[username,setUsername]=useState(""),[password,setPassword]=useState(""),[status,setStatus]=useState("active");
 const [show,setShow]=useState(false),[saving,setSaving]=useState(false),[loading,setLoading]=useState(true),[legacy,setLegacy]=useState(true);
 const [error,setError]=useState(""),[success,setSuccess]=useState("");
 const inFlight=useRef(false),form=useRef<HTMLFormElement>(null);
 async function load(){setLoading(true);try{const r=await fetch('/api/admin/choferes');const d=await r.json();if(!r.ok)throw new Error(d.error);setRows(d.choferes);setLegacy(d.legacyEnabled)}catch(e){setError(e instanceof Error?e.message:"No se pudo cargar el listado.")}finally{setLoading(false)}}
 useEffect(()=>{void load()},[]);
 function clear(){setEditing(null);setName("");setUsername("");setPassword("");setShow(false);setStatus("active")}
 function edit(d:Driver){setEditing(d);setName(d.name);setUsername(d.username);setStatus(d.status);setPassword("");setShow(false);setError("");setSuccess("");form.current?.scrollIntoView({behavior:"smooth",block:"start"})}
 async function mutate(method:string,body:object){const r=await fetch('/api/admin/choferes',{method,headers:{'content-type':'application/json'},body:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw new Error(d.error||"No se pudo guardar el cambio.");return d}
 async function run(action:()=>Promise<void>){if(inFlight.current)return;inFlight.current=true;setSaving(true);setError("");setSuccess("");try{await action()}catch(e){setError(e instanceof Error?e.message:"No se pudo guardar.")}finally{inFlight.current=false;setSaving(false)}}
 async function save(e:FormEvent){e.preventDefault();await run(async()=>{const d=await mutate(editing?'PATCH':'POST',{name,username,password,...(editing?{id:editing.id,version:editing.version,status}:{})});setSuccess(`Chofer ${d.chofer.name} ${editing?'actualizado':'creado'}.`);clear();await load()})}
 async function remove(d:Driver){if(!confirm(`¿Eliminar el acceso de ${d.name}? Sus guías y comprobantes se conservarán.`))return;await run(async()=>{await mutate('DELETE',{id:d.id,version:d.version});if(editing?.id===d.id)clear();setSuccess('Acceso eliminado.');await load()})}
 async function changeStatus(d:Driver){await run(async()=>{await mutate('PATCH',{id:d.id,version:d.version,name:d.name,username:d.username,status:d.status==='active'?'inactive':'active'});setSuccess('Estado actualizado.');await load()})}
 async function toggleLegacy(){if(!confirm(legacy?'¿Desactivar la clave compartida? Los choferes deberán usar sus usuarios individuales.':'¿Volver a habilitar la clave compartida anterior?'))return;await run(async()=>{const d=await mutate('PATCH',{action:'legacy',enabled:!legacy});setLegacy(d.legacyEnabled);setSuccess('Acceso compartido actualizado.')})}
 return <section className="admin-clients">
  <form className="client-create-card" ref={form} onSubmit={save}>
   <span className="eyebrow">USUARIOS DE CHOFERES</span><h2>{editing?'Editar chofer':'Crear chofer'}</h2>
   <p>Crea un acceso individual para cada chofer.</p>
   <label>Nombre del chofer<input required minLength={2} maxLength={120} value={name} onChange={e=>setName(e.target.value)} autoComplete="off" disabled={saving}/></label>
   <label>Usuario<input required minLength={3} maxLength={80} pattern="[a-zA-Z0-9._@\-]+" value={username} onChange={e=>setUsername(e.target.value)} autoComplete="off" disabled={saving}/></label>
   <label>{editing?'Nueva contraseña (opcional)':'Contraseña'}<input required={!editing} minLength={8} maxLength={128} type={show?'text':'password'} value={password} onChange={e=>setPassword(e.target.value)} autoComplete="new-password" disabled={saving}/><small>{editing?'Déjala vacía para conservar la actual.':'Mínimo 8 caracteres.'}</small></label>
   <label className="client-password-toggle"><input type="checkbox" checked={show} onChange={e=>setShow(e.target.checked)}/>Mostrar contraseña</label>
   {editing&&<label>Estado<select value={status} disabled={saving} onChange={e=>setStatus(e.target.value)}>{Object.entries(statusName).map(([v,n])=><option key={v} value={v}>{n}</option>)}</select></label>}
   {error&&<p className="error" role="alert">{error}</p>}{success&&<p className="client-created" role="status">{success}</p>}
   <button className="client-create-button" disabled={saving}>{saving?'Guardando…':editing?'Guardar cambios':'Crear chofer'}</button>
   {editing&&<button type="button" className="client-cancel" disabled={saving} onClick={clear}>Cancelar edición</button>}
  </form>
  <div className="client-list-card"><div className="client-list-heading"><h2>Choferes registrados</h2><button className="panel-link" disabled={saving||loading} onClick={load}>Actualizar</button></div>
   {loading?<p>Cargando choferes…</p>:rows.length?<div className="client-table-wrap"><table><thead><tr><th>Chofer / usuario</th><th>Estado</th><th>Acciones</th></tr></thead><tbody>{rows.map(d=><tr key={d.id}><td>{d.name}<span className="client-username">{d.username}</span></td><td><span className={`client-status ${d.status}`}>{statusName[d.status]}</span></td><td><div className="client-row-actions"><button disabled={saving} onClick={()=>edit(d)}>Editar</button><button disabled={saving} onClick={()=>changeStatus(d)}>{d.status==='active'?'Desactivar':'Activar'}</button><button disabled={saving} onClick={()=>remove(d)}>Eliminar acceso</button></div></td></tr>)}</tbody></table></div>:<p>Todavía no has creado usuarios de choferes.</p>}
   <div className="driver-access-note"><h3>Transición de accesos</h3><p>La clave compartida anterior está <strong>{legacy?'habilitada':'desactivada'}</strong>. Cuando todos tengan usuario y contraseña, desactívala para exigir el acceso individual.</p><button className="panel-link" disabled={saving||loading} onClick={toggleLegacy}>{legacy?'Desactivar clave compartida':'Habilitar clave compartida'}</button></div>
  </div>
 </section>
}
