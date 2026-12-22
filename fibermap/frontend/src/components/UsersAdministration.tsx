import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { apiJson } from '../lib/api';
import DismissibleAlert from './DismissibleAlert';
import './EditRequestsPage.css';

type Role = 'VIEWER' | 'OPERATOR';
type Account = { id: string; name: string; email: string; status: string; roles: { name: string }[] };
type Draft = { name: string; email: string; password: string; role: Role; status: 'ACTIVE' | 'INACTIVE' };
const blank = (): Draft => ({ name: '', email: '', password: '', role: 'VIEWER', status: 'ACTIVE' });
const label = (roles: Account['roles']) => roles.map(r => ({ ADMIN: 'Administrador', OPERATOR: 'Técnico', VIEWER: 'Visualizador' }[r.name] ?? r.name)).join(', ') || 'Sin rol';

export default function UsersAdministration() {
  const [users, setUsers] = useState<Account[]>([]);
  const [draft, setDraft] = useState<Draft>(blank);
  const [editing, setEditing] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const load = useCallback(async () => {
    setBusy(true); setError('');
    try { setUsers(await apiJson<Account[]>('/users')); }
    catch (e) { setError(e instanceof Error ? e.message : 'No se pudieron cargar los usuarios.'); }
    finally { setBusy(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const edit = (user: Account) => {
    setEditing(user.id);
    setDraft({ name: user.name, email: user.email, password: '', role: user.roles.some(r => r.name === 'OPERATOR') ? 'OPERATOR' : 'VIEWER', status: user.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE' });
    setShowForm(true); setNotice(''); setError('');
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      const body = { name: draft.name.trim(), email: draft.email.trim(), roleNames: [draft.role], ...(editing ? { status: draft.status } : { password: draft.password }) };
      await apiJson(editing ? `/users/${editing}` : '/users', { method: editing ? 'PATCH' : 'POST', body: JSON.stringify(body) });
      setShowForm(false); setEditing(null); setDraft(blank());
      await load(); setNotice(editing ? 'Usuario actualizado.' : 'Usuario creado.');
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo guardar el usuario.'); }
    finally { setBusy(false); }
  };
  return <div className="view-panel edit-requests"><div className="requests-content">
    <header className="requests-header"><div><h2>Usuarios</h2><p>Administra cuentas de técnicos y visualizadores.</p></div>
      <button type="button" className="btn-secondary" onClick={() => void load()} disabled={busy}>Actualizar</button>
      <button type="button" className="btn-primary" onClick={() => { setDraft(blank()); setEditing(null); setShowForm(true); setError(''); }} disabled={busy}>Agregar usuario</button>
    </header>
    {error && <DismissibleAlert className="requests-alert" onClose={() => setError('')}>{error}</DismissibleAlert>}
    {notice && <DismissibleAlert role="status" className="requests-notice" onClose={() => setNotice('')}>{notice}</DismissibleAlert>}
    {showForm && <form className="request-card" onSubmit={submit}>
      <h3>{editing ? 'Editar usuario' : 'Nuevo usuario'}</h3>
      <div className="users-form-grid">
        <label>Nombre<input required value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
        <label>Correo<input required type="email" value={draft.email} onChange={e => setDraft({ ...draft, email: e.target.value })} /></label>
        {!editing && <label>Contraseña inicial<input required type="password" minLength={8} value={draft.password} onChange={e => setDraft({ ...draft, password: e.target.value })} /></label>}
        <label>Rol<select value={draft.role} onChange={e => setDraft({ ...draft, role: e.target.value as Role })}><option value="VIEWER">Visualizador</option><option value="OPERATOR">Técnico</option></select></label>
        {editing && <label>Estado<select value={draft.status} onChange={e => setDraft({ ...draft, status: e.target.value as Draft['status'] })}><option value="ACTIVE">Activo</option><option value="INACTIVE">Inactivo</option></select></label>}
      </div>
      <div className="requests-actions"><button type="button" className="btn-secondary" disabled={busy} onClick={() => setShowForm(false)}>Cancelar</button><button className="btn-primary" disabled={busy || !draft.name.trim()}>{busy ? 'Guardando…' : 'Guardar usuario'}</button></div>
    </form>}
    {busy && <p role="status">Cargando…</p>}
    <div className="users-list">{users.map(user => <article className="request-card" key={user.id}>
      <header><div><h3>{user.name}</h3><p>{user.email}</p></div><span className={`request-status ${user.status === 'ACTIVE' ? 'APPROVED' : 'REJECTED'}`}>{user.status === 'ACTIVE' ? 'Activo' : 'Inactivo'}</span></header>
      <p>{label(user.roles)}</p>
      {!user.roles.some(r => r.name === 'ADMIN') && <div><button type="button" className="btn-secondary" disabled={busy} onClick={() => edit(user)}>Editar usuario</button></div>}
    </article>)}</div>
    {!busy && !users.length && <p className="requests-empty">No hay usuarios registrados.</p>}
  </div></div>;
}
