"use client";
import { FormEvent, useEffect, useRef, useState } from "react";

export type AdminSession = { id: number | null; name: string; username: string | null; setup: boolean };
type Admin = { id: number; name: string; username: string; status: string; version: string; lastLoginAt: number | null };

const statusName: Record<string, string> = { active: "Activo", inactive: "Inactivo" };
const lastLogin = (ms: number | null) => ms
  ? `Último ingreso: ${new Date(ms).toLocaleString("es-EC", { dateStyle: "medium", timeStyle: "short" })}`
  : "Todavía no ha ingresado";

export default function AdminAccounts({ session, onChanged }: { session: AdminSession | null; onChanged: (createdUsername?: string) => void }) {
  const [rows, setRows] = useState<Admin[]>([]), [editing, setEditing] = useState<Admin | null>(null);
  const [name, setName] = useState(""), [username, setUsername] = useState(""), [password, setPassword] = useState(""), [status, setStatus] = useState("active");
  const [show, setShow] = useState(false), [saving, setSaving] = useState(false), [loading, setLoading] = useState(true);
  const [error, setError] = useState(""), [success, setSuccess] = useState("");
  const inFlight = useRef(false), form = useRef<HTMLFormElement>(null);

  async function load() {
    setLoading(true);
    try {
      const r = await fetch("/api/admin/administradores");
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      setRows(d.administradores);
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo cargar el listado."); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);

  function clear() { setEditing(null); setName(""); setUsername(""); setPassword(""); setShow(false); setStatus("active"); }
  function edit(a: Admin) {
    setEditing(a); setName(a.name); setUsername(a.username); setStatus(a.status); setPassword(""); setShow(false); setError(""); setSuccess("");
    form.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  async function mutate(method: string, body: object) {
    const r = await fetch("/api/admin/administradores", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || "No se pudo guardar el cambio.");
    return d;
  }
  async function run(action: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true; setSaving(true); setError(""); setSuccess("");
    try { await action(); } catch (e) { setError(e instanceof Error ? e.message : "No se pudo guardar."); }
    finally { inFlight.current = false; setSaving(false); }
  }
  async function save(e: FormEvent) {
    e.preventDefault();
    await run(async () => {
      const d = await mutate(editing ? "PATCH" : "POST", { name, username, password, ...(editing ? { id: editing.id, version: editing.version, status } : {}) });
      setSuccess(session?.setup && !editing
        ? `Administrador ${d.administrador.name} creado. Cierra sesión e ingresa con ese usuario: la clave de instalación ya no funciona.`
        : `Administrador ${d.administrador.name} ${editing ? "actualizado" : "creado"}.`);
      clear();
      await load();
      // Si cambió la propia cuenta (o se creó el primero), la sesión puede haber cambiado.
      onChanged(editing ? undefined : d.administrador.username);
    });
  }
  async function remove(a: Admin) {
    if (!confirm(`¿Eliminar el acceso de ${a.name}? No podrá volver a ingresar al panel.`)) return;
    await run(async () => { await mutate("DELETE", { id: a.id, version: a.version }); if (editing?.id === a.id) clear(); setSuccess("Acceso eliminado."); await load(); });
  }
  async function changeStatus(a: Admin) {
    await run(async () => {
      await mutate("PATCH", { id: a.id, version: a.version, name: a.name, username: a.username, status: a.status === "active" ? "inactive" : "active" });
      setSuccess("Estado actualizado."); await load();
    });
  }

  return <section className="admin-clients">
    <form className="client-create-card" ref={form} onSubmit={save}>
      <span className="eyebrow">ADMINISTRADORES</span>
      <h2>{editing ? "Editar administrador" : session?.setup ? "Crea tu usuario" : "Crear administrador"}</h2>
      <p>{session?.setup ? "Este será el usuario principal del panel. Podrás agregar más administradores después." : "Cada persona con acceso al panel debe tener su propio usuario."}</p>
      <label>Nombre<input required minLength={2} maxLength={120} value={name} onChange={e => setName(e.target.value)} autoComplete="off" disabled={saving} /></label>
      <label>Usuario<input required minLength={3} maxLength={80} pattern="[a-zA-Z0-9._@\-]+" value={username} onChange={e => setUsername(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} disabled={saving} /></label>
      <label>{editing ? "Nueva contraseña (opcional)" : "Contraseña"}
        <input required={!editing} minLength={10} maxLength={128} type={show ? "text" : "password"} value={password} onChange={e => setPassword(e.target.value)} autoComplete="new-password" disabled={saving} />
        <small>{editing ? "Déjala vacía para conservar la actual. Si la cambias, se cerrarán sus sesiones abiertas." : "Mínimo 10 caracteres."}</small>
      </label>
      <label className="client-password-toggle"><input type="checkbox" checked={show} onChange={e => setShow(e.target.checked)} />Mostrar contraseña</label>
      {editing && editing.id !== session?.id && <label>Estado<select value={status} disabled={saving} onChange={e => setStatus(e.target.value)}>{Object.entries(statusName).map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label>}
      {error && <p className="error" role="alert">{error}</p>}
      {success && <p className="client-created" role="status">{success}</p>}
      <button className="client-create-button" disabled={saving}>{saving ? "Guardando…" : editing ? "Guardar cambios" : "Crear administrador"}</button>
      {editing && <button type="button" className="client-cancel" disabled={saving} onClick={clear}>Cancelar edición</button>}
    </form>
    <div className="client-list-card">
      <div className="client-list-heading"><h2>Administradores registrados</h2><button className="panel-link" disabled={saving || loading} onClick={load}>Actualizar</button></div>
      {loading ? <p>Cargando administradores…</p> : rows.length ? <div className="client-table-wrap"><table>
        <thead><tr><th>Administrador / usuario</th><th>Estado</th><th>Acciones</th></tr></thead>
        <tbody>{rows.map(a => <tr key={a.id}>
          <td>{a.name}{a.id === session?.id && <strong className="admin-you"> (tú)</strong>}<span className="client-username">{a.username}</span><span className="client-username">{lastLogin(a.lastLoginAt)}</span></td>
          <td><span className={`client-status ${a.status}`}>{statusName[a.status] ?? a.status}</span></td>
          <td><div className="client-row-actions">
            <button disabled={saving} onClick={() => edit(a)}>Editar</button>
            {a.id !== session?.id && <>
              <button disabled={saving} onClick={() => changeStatus(a)}>{a.status === "active" ? "Desactivar" : "Activar"}</button>
              <button disabled={saving} onClick={() => remove(a)}>Eliminar acceso</button>
            </>}
          </div></td>
        </tr>)}</tbody>
      </table></div> : <p>Todavía no hay administradores registrados. Crea el primero con el formulario.</p>}
    </div>
  </section>;
}
