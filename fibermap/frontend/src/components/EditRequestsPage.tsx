import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Check, CheckCircle2, Clock3, RefreshCw, Send, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { apiJson } from '../lib/api';
import DismissibleAlert from './DismissibleAlert';
import './EditRequestsPage.css';

type Decision = 'APPROVED' | 'REJECTED';
interface EditRequest {
  id: string;
  requesterId: string;
  requester: { name: string; email: string };
  reason: string;
  createdAt: string;
  status: 'PENDING' | Decision;
  reviewer: { name: string } | null;
  reviewedAt: string | null;
  response: string | null;
  scopes: string[];
  expiresAt: string | null;
  revokedAt: string | null;
  revokedBy: { name: string } | null;
}
interface Inbox {
  canReview: boolean;
  canEdit: boolean;
  canRequest: boolean;
  requests: EditRequest[];
}

const labels = { PENDING: 'Pendiente', APPROVED: 'Aprobada', REJECTED: 'Rechazada' };
const dateFormat = new Intl.DateTimeFormat('es-EC', { dateStyle: 'medium', timeStyle: 'short' });
const date = (timestamp: string) => dateFormat.format(new Date(timestamp));
const errorText = (error: unknown) => error instanceof Error ? error.message : 'No se pudo procesar la petición.';

export default function EditRequestsPage() {
  const { user } = useAuth();
  const [inbox, setInbox] = useState<Inbox | null>(null);
  const [reason, setReason] = useState('');
  const [responses, setResponses] = useState<Record<string, string>>({});
  const [history, setHistory] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [grantScopes, setGrantScopes] = useState<string[]>([]);
  const [duration, setDuration] = useState(60);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 10000);
    return () => window.clearInterval(timer);
  }, []);

  const load = useCallback(async (signal?: AbortSignal) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const data = await apiJson<Inbox>('/edit-requests', { signal }, 'No se pudieron cargar las peticiones.');
      if (signal?.aborted) return;
      setInbox(data);
    } catch (err) {
      if (!signal?.aborted) setError(errorText(err));
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !reason.trim()) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const request = await apiJson<EditRequest>('/edit-requests', {
        method: 'POST', body: JSON.stringify({ reason: reason.trim() }),
      });
      setInbox(current => current && { ...current, requests: [request, ...current.requests] });
      setReason('');
      setNotice('Petición enviada. Un administrador revisará tu solicitud.');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function review(id: string, status: Decision) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const updated = await apiJson<EditRequest>(`/edit-requests/${id}`, {
        method: 'PATCH', body: JSON.stringify({ status, response: responses[id]?.trim(), ...(status === 'APPROVED' ? { scopes: grantScopes, durationMinutes: duration } : {}) }),
      });
      setInbox(current => current && {
        ...current, requests: current.requests.map(item => item.id === id ? updated : item),
      });
      setNotice(`Petición de ${updated.requester.name} ${labels[updated.status].toLowerCase()}. Puedes consultarla en el historial.`);
      setReviewing(null);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function revoke(item: EditRequest) {
    if (busy || !window.confirm(`¿Revocar este permiso de ${item.requester.name}? Otros permisos vigentes que tenga seguirán activos.`)) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const updated = await apiJson<EditRequest>(`/edit-requests/${item.id}/revoke`, { method: 'POST' }, 'No se pudo revocar el permiso.');
      setInbox(current => current && { ...current, requests: current.requests.map(request => request.id === item.id ? updated : request) });
      setNotice('Permiso revocado. Las próximas modificaciones se comprobarán de inmediato.');
    } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  }

  const pending = inbox?.requests.filter(item => item.status === 'PENDING') ?? [];
  const resolved = inbox?.requests.filter(item => item.status !== 'PENDING') ?? [];
  const items = inbox?.canReview ? (history ? resolved : pending) : inbox?.requests;
  return <div className="view-panel edit-requests">
    <div className="requests-content">
      <header className="requests-header">
        <div>
          <h2>Peticiones de edición</h2>
          <p>{inbox?.canReview
            ? 'Revisa lo que necesita realizar cada persona y concede acciones por tiempo limitado.'
            : 'Consulta el estado de tus solicitudes de acceso a FiberMap.'}</p>
        </div>
        <button className="btn-secondary" type="button" onClick={() => void load()} disabled={busy}>
          <RefreshCw size={16} aria-hidden="true" /> Actualizar
        </button>
      </header>
      {error && <DismissibleAlert className="requests-alert" onClose={() => setError('')}>{error}</DismissibleAlert>}
      {notice && <DismissibleAlert className="requests-notice" role="status" onClose={() => setNotice('')}>{notice}</DismissibleAlert>}
      {!inbox && busy && <p role="status">Cargando peticiones…</p>}
      {inbox && <>
        {inbox.canRequest && !pending.length && <form className="request-card" onSubmit={submit}>
          <label>Motivo de la petición
            <textarea required maxLength={500} rows={3} disabled={busy} value={reason}
              onChange={event => setReason(event.target.value)}
              placeholder="Indica qué necesitas editar y en qué zona." />
          </label>
          <div className="requests-actions">
            <small>{reason.length} / 500</small>
            <button className="btn-primary" disabled={busy || !reason.trim()}><Send size={16} aria-hidden="true" /> Solicitar edición</button>
          </div>
        </form>}
        {inbox.canRequest && pending.length > 0 && <p className="requests-state">
          <Clock3 aria-hidden="true" size={18} /> Tu petición está en revisión. Pulsa Actualizar para consultar la decisión.
        </p>}
        {inbox.canEdit && !inbox.canReview && <p className="requests-state">
          <CheckCircle2 aria-hidden="true" size={18} /> Tienes permisos temporales vigentes.
        </p>}
        {inbox.canReview ? <div className="request-tabs" role="group" aria-label="Filtrar peticiones">
          <button type="button" aria-pressed={!history} onClick={() => setHistory(false)}>Pendientes ({pending.length})</button>
          <button type="button" aria-pressed={history} onClick={() => setHistory(true)}>Historial ({resolved.length})</button>
        </div> : <h3>Mis peticiones</h3>}
        {!items?.length && <p className="requests-empty">{inbox.canReview
          ? history ? 'Todavía no hay decisiones registradas.' : 'No hay peticiones pendientes.'
          : 'Aún no has enviado peticiones.'}</p>}
        {items?.map(item => <article key={item.id} className="request-card">
          <header>
            <div>
              {inbox.canReview && <><h3>{item.requester.name}</h3><p>{item.requester.email}</p></>}
              <small>Enviada el {date(item.createdAt)}</small>
            </div>
            <span className={`request-status ${item.revokedAt ? 'REJECTED' : item.status}`}>{item.revokedAt ? 'Revocada' : item.status === 'APPROVED' && item.expiresAt && new Date(item.expiresAt).getTime() <= now ? 'Vencida' : labels[item.status]}</span>
          </header>
          <p className="request-reason">{item.reason}</p>
          {item.status === 'APPROVED' && item.expiresAt && <p>Permiso hasta {date(item.expiresAt)}. Acciones: {item.scopes.map(scope => ({ 'network.create': 'crear red', 'network.update': 'modificar red', 'network.delete': 'eliminar red', 'customers.create': 'crear clientes', 'customers.update': 'modificar clientes', 'customers.delete': 'eliminar clientes' }[scope] ?? scope)).join(', ')}.</p>}
          {item.reviewedAt && <footer>
            <small>{labels[item.status]} por {item.reviewer?.name || 'Administración'} el {date(item.reviewedAt)}</small>
            {item.response && <p className="request-reason">{item.response}</p>}
            {item.revokedAt && <p><small>Revocada por {item.revokedBy?.name || 'Administración'} el {date(item.revokedAt)}</small></p>}
          </footer>}
          {inbox.canReview && history && item.status === 'APPROVED' && !item.revokedAt && item.expiresAt && new Date(item.expiresAt).getTime() > now && item.scopes.length > 0 &&
            <div><button type="button" className="btn-secondary request-reject" disabled={busy} onClick={() => void revoke(item)}>Revocar permiso</button></div>}
          {inbox.canReview && item.status === 'PENDING' && item.requesterId !== user?.id && <>
            <button type="button" className="btn-primary" onClick={() => { setReviewing(item.id); setGrantScopes([]); setDuration(60); }}>Revisar petición</button>
            {reviewing === item.id && <div className="permission-overlay"><section className="permission-dialog" role="dialog" aria-modal="true" aria-labelledby="review-title">
            <h2 id="review-title">Revisar petición de {item.requester.name}</h2>
            <p className="request-reason">{item.reason}</p>
            <fieldset><legend>Acciones autorizadas</legend>
              {([['network.create','Crear elementos y conexiones de red'],['network.update','Modificar elementos y conexiones de red'],['network.delete','Eliminar elementos y conexiones de red'],['customers.create','Crear clientes'],['customers.update','Modificar clientes'],['customers.delete','Eliminar clientes']] as const).map(([value, label]) =>
                <label key={value}><input type="checkbox" checked={grantScopes.includes(value)} onChange={event => setGrantScopes(current => event.target.checked ? [...current, value] : current.filter(s => s !== value))} /> {label}</label>)}
            </fieldset>
            <label>Duración del permiso<select value={duration} onChange={event => setDuration(Number(event.target.value))}><option value={15}>15 minutos</option><option value={60}>1 hora</option><option value={240}>4 horas</option><option value={480}>8 horas</option><option value={1440}>1 día</option><option value={10080}>7 días</option></select></label>
            <label>Respuesta opcional
              <textarea disabled={busy} maxLength={500} rows={2} value={responses[item.id] ?? ''}
                placeholder="Escribe una nota para quien hizo la petición."
                onChange={event => setResponses({ ...responses, [item.id]: event.target.value })} />
            </label>
            <div className="requests-actions">
              <button type="button" className="btn-secondary request-reject" disabled={busy} onClick={() => review(item.id, 'REJECTED')}>
                <X size={16} aria-hidden="true" /> Rechazar
              </button>
              <button type="button" className="btn-primary" disabled={busy || !grantScopes.length} onClick={() => review(item.id, 'APPROVED')}>
                <Check size={16} aria-hidden="true" /> Aprobar
              </button>
              <button type="button" className="btn-secondary" onClick={() => setReviewing(null)}>Cancelar</button>
            </div>
            </section></div>}
          </>}
        </article>)}
      </>}
    </div>
  </div>;
}
