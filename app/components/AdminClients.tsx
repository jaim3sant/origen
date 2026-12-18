"use client";
import { companyColorPalette, companyColorKey, defaultCompanyColor } from "../../lib/company-colors";
import { FormEvent, useEffect, useRef, useState } from "react";
type Client = { company: string; username: string; status: string; version: string; color: string; notificationEmail?: string };
export default function AdminClients({ onCreated }: { onCreated: () => void }) {
  const [clients, setClients] = useState<Client[]>([]), [editing, setEditing] = useState<Client | null>(null);
  const [company, setCompany] = useState(""), [username, setUsername] = useState(""), [password, setPassword] = useState("");
  const [color, setColor] = useState(""), [notificationEmail, setNotificationEmail] = useState("");
  const [status, setStatus] = useState("active"), [filter, setFilter] = useState("all");
  const [showPassword, setShowPassword] = useState(false), [saving, setSaving] = useState(false), [loading, setLoading] = useState(true);
  const [error, setError] = useState(""), [success, setSuccess] = useState("");
  const inFlight = useRef(false), form = useRef<HTMLFormElement>(null);
  async function load() {
    setLoading(true);
    try {
      const r = await fetch("/api/admin/clientes", { cache: "no-store" });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || "No se pudieron cargar los clientes.");
      setClients(data.clientes);
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudieron cargar los clientes."); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);
  function clearForm() { setEditing(null); setCompany(""); setUsername(""); setPassword(""); setShowPassword(false); setStatus("active"); setColor(""); setNotificationEmail(""); }
  function edit(c: Client) {
    setEditing(c); setColor(c.color); setNotificationEmail(c.notificationEmail ?? ""); setCompany(c.company); setUsername(c.username); setStatus(c.status); setPassword(""); setShowPassword(false); setError(""); setSuccess("");
    form.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  async function mutate(method: string, body: object, original?: string) {
    const r = await fetch("/api/admin/clientes", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || "No se pudo guardar el cambio.");
    setClients(rows => [...rows.filter(c => c.username !== original), ...(data.cliente ? [data.cliente] : [])].map(c => data.cliente && companyColorKey(c.company) === companyColorKey(data.cliente.company) ? { ...c, color: data.cliente.color, notificationEmail: data.cliente.notificationEmail ?? c.notificationEmail } : c).sort((a,b) => a.company.localeCompare(b.company,"es") || a.username.localeCompare(b.username,"es")));
    onCreated(); return data;
  }
  async function save(e: FormEvent) {
    e.preventDefault(); if (inFlight.current) return;
    inFlight.current = true; setSaving(true); setError(""); setSuccess("");
    try {
      const data = await mutate(editing ? "PATCH" : "POST", { company, username, password, notificationEmail, ...(color && (!editing || color !== editing.color) ? { color } : {}), ...(editing ? { status, originalUsername: editing.username, version: editing.version } : {}) }, editing?.username);
      setSuccess(editing ? `Usuario ${data.cliente.username} actualizado. Cambios guardados correctamente.` : `Cliente ${data.cliente.company} creado. Ya puede ingresar con el usuario ${data.cliente.username} y la contraseña que definiste.`);
      clearForm();
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo guardar el cambio."); }
    finally { inFlight.current = false; setSaving(false); }
  }
  async function action(c: Client, remove = false) {
    if (inFlight.current) return;
    if (remove && !window.confirm(`¿Eliminar el acceso de ${c.username}? Se cerrarán sus sesiones y se conservarán las guías de ${c.company}. Para suspenderlo temporalmente, usa Inactivar.`)) return;
    inFlight.current = true; setSaving(true); setError(""); setSuccess("");
    try {
      const nextStatus = c.status === "active" ? "inactive" : "active";
      await mutate(remove ? "DELETE" : "PATCH", { originalUsername: c.username, version: c.version, ...(!remove ? { status: nextStatus } : {}) }, c.username);
      if (editing?.username === c.username) clearForm();
      setSuccess(remove ? `Acceso de ${c.username} eliminado. Sus guías se conservaron.` : `Usuario ${c.username} ${nextStatus === "active" ? "activado" : "inactivado; sus sesiones se cerraron"}.`);
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo actualizar el usuario."); }
    finally { inFlight.current = false; setSaving(false); }
  }
  const previewColor = color || clients.find(c => companyColorKey(c.company) === companyColorKey(company))?.color || defaultCompanyColor(company);
  const visible = clients.filter(c => filter === "all" || c.status === filter);
  return <section className="admin-clients">
    <form ref={form} className="client-create-card" onSubmit={save}>
      <span className="eyebrow">{editing ? "EDITAR ACCESO" : "NUEVO ACCESO"}</span>
      <h2>{editing ? "Editar usuario" : "Crear cliente"}</h2>
      <p>{editing ? "Actualiza los datos de acceso del cliente." : "Define la empresa y los datos que usará para ingresar al portal."}</p>
      <label>Empresa<input required readOnly={!!editing} maxLength={120} value={company} onChange={e => setCompany(e.target.value)} placeholder="Nombre de la empresa" />{editing && <small>La empresa queda fija para conservar las guías y los reportes de Google Sheets.</small>}</label>
      <fieldset className="company-color-picker">
        <legend>Color de la empresa</legend>
        <div className="company-color-options" role="group" aria-label="Color de la empresa">
          {!editing && <button type="button" className={`company-color-auto ${!color ? "selected" : ""}`} aria-pressed={!color} onClick={() => setColor("")}>Automático</button>}
          {companyColorPalette.map(c => <button key={c.value} type="button" className={`company-color-choice ${color === c.value ? "selected" : ""}`} style={{ backgroundColor: c.value }} title={c.label} aria-label={c.label} aria-pressed={color === c.value} onClick={() => setColor(c.value)}>{color === c.value ? "✓" : ""}</button>)}
        </div>
        <div className="company-color-preview" style={{ borderLeftColor: previewColor }}><span>Vista previa</span><strong>{company || "Nombre de la empresa"}</strong></div>
        <small>Se comparte con todos los usuarios de esta empresa y se muestra en Guías y Agenda.</small>
      </fieldset>
      <label>Correo para avisos<input type="text" inputMode="email" autoCapitalize="none" autoComplete="off" spellCheck={false} maxLength={600} value={notificationEmail} onChange={e => setNotificationEmail(e.target.value)} placeholder="logistica@empresa.com" /><small>Recibe la confirmación de cada guía y el aviso si no hay disponibilidad. Para varios, sepáralos con coma. Se comparte con todos los usuarios de esta empresa.</small></label>
      <label>Usuario<input required minLength={3} maxLength={editing ? 120 : 80} pattern={editing && username.trim().toLowerCase() === editing.username.toLowerCase() ? undefined : "[a-zA-Z0-9._@\\-]{3,80}"} autoCapitalize="none" autoComplete="off" spellCheck={false} value={username} onChange={e => setUsername(e.target.value)} placeholder="Ej. cliente.nuevo" /><small>Sin espacios. Puede ser un nombre de usuario o correo.</small></label>
      <label>{editing ? "Nueva contraseña (opcional)" : "Contraseña"}<input required={!editing} type={showPassword ? "text" : "password"} minLength={8} maxLength={128} autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} /><small>{editing ? "Déjala vacía para mantener la actual. La nueva debe tener al menos 8 caracteres." : "Mínimo 8 caracteres. Compártela directamente con el cliente."}</small></label>
      <label className="client-password-toggle"><input type="checkbox" checked={showPassword} onChange={e => setShowPassword(e.target.checked)} />Mostrar contraseña</label>
      {editing && <label>Estado<select value={status} onChange={e => setStatus(e.target.value)}><option value="active">Activo</option><option value="inactive">Inactivo</option></select><small>Inactivo impide ingresar y cierra las sesiones abiertas.</small></label>}
      {error && <p className="error" role="alert">{error}</p>}
      {success && <p className="client-created" role="status">{success}</p>}
      <button className="client-create-button" disabled={saving || loading}>{saving ? "Guardando…" : editing ? "Guardar cambios" : "Crear cliente"}</button>
      {editing && <button type="button" className="panel-link client-cancel" disabled={saving} onClick={clearForm}>Cancelar edición</button>}
    </form>
    <section className="client-list-card">
      <div className="client-list-heading"><div><span className="eyebrow">ACCESOS AL PORTAL</span><h2>Clientes registrados</h2></div><button type="button" className="panel-link" disabled={loading || saving} onClick={() => { clearForm(); setError(""); load(); }}>Actualizar</button></div>
      <p>Inactiva un acceso para suspenderlo temporalmente o elimínalo si ya no se usará. Las guías se conservan.</p>
      <div className="client-status-filters" aria-label="Filtrar usuarios por estado">{[["all","Todos"],["active","Activos"],["inactive","Inactivos"]].map(([value,label]) => <button type="button" key={value} className={filter === value ? "selected" : ""} onClick={() => setFilter(value)}>{label} <b>{clients.filter(c => value === "all" || c.status === value).length}</b></button>)}</div>
      {loading ? <p role="status">Cargando clientes…</p> : visible.length ? <div className="client-table-wrap"><table><thead><tr><th>Empresa / usuario</th><th>Estado</th><th>Acciones</th></tr></thead><tbody>{visible.map(c => <tr key={c.username}><td><strong className="company-with-color"><i aria-hidden="true" style={{ backgroundColor: c.color }} />{c.company}</strong><small className="client-username">{c.username}</small><small className="client-username">{c.notificationEmail ? `Avisos: ${c.notificationEmail}` : "Sin correo de avisos"}</small></td><td><span className={`client-status ${c.status}`}>{c.status === "active" ? "Activo" : "Inactivo"}</span></td><td><div className="client-row-actions"><button type="button" disabled={saving} onClick={() => edit(c)} aria-label={`Editar ${c.username}`}>Editar</button><button type="button" disabled={saving} onClick={() => action(c)} aria-label={`${c.status === "active" ? "Inactivar" : "Activar"} ${c.username}`}>{c.status === "active" ? "Inactivar" : "Activar"}</button><button type="button" disabled={saving} className="client-delete" onClick={() => action(c,true)} aria-label={`Eliminar ${c.username}`}>Eliminar</button></div></td></tr>)}</tbody></table></div> : <p>No hay usuarios en este estado.</p>}
    </section>
  </section>;
}
