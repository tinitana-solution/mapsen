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
  const { user, canEdit, refreshPermissions } = useAuth();
  const [inbox, setInbox] = useState<Inbox | null>(null);
  const [reason, setReason] = useState('');
  const [responses, setResponses] = useState<Record<string, string>>({});
  const [history, setHistory] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async (signal?: AbortSignal) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const data = await apiJson<Inbox>('/edit-requests', { signal }, 'No se pudieron cargar las peticiones.');
      if (signal?.aborted) return;
      setInbox(data);
      if (data.canEdit !== canEdit) await refreshPermissions();
    } catch (err) {
      if (!signal?.aborted) setError(errorText(err));
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }, [canEdit, refreshPermissions]);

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
        method: 'PATCH', body: JSON.stringify({ status, response: responses[id]?.trim() }),
      });
      setInbox(current => current && {
        ...current, requests: current.requests.map(item => item.id === id ? updated : item),
      });
      setNotice(`Petición de ${updated.requester.name} ${labels[updated.status].toLowerCase()}. Puedes consultarla en el historial.`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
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
            ? 'Al aprobar una petición, el visualizador pasa a ser operador y puede editar la red y los clientes en todos los proyectos.'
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
        {inbox.canEdit && canEdit && !inbox.canReview && <p className="requests-state">
          <CheckCircle2 aria-hidden="true" size={18} /> Ya tienes acceso de edición como operador.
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
            <span className={`request-status ${item.status}`}>{labels[item.status]}</span>
          </header>
          <p className="request-reason">{item.reason}</p>
          {item.reviewedAt && <footer>
            <small>{labels[item.status]} por {item.reviewer?.name || 'Administración'} el {date(item.reviewedAt)}</small>
            {item.response && <p className="request-reason">{item.response}</p>}
          </footer>}
          {inbox.canReview && item.status === 'PENDING' && item.requesterId !== user?.id && <>
            <label>Respuesta opcional
              <textarea disabled={busy} maxLength={500} rows={2} value={responses[item.id] ?? ''}
                placeholder="Escribe una nota para quien hizo la petición."
                onChange={event => setResponses({ ...responses, [item.id]: event.target.value })} />
            </label>
            <div className="requests-actions">
              <button type="button" className="btn-secondary request-reject" disabled={busy} onClick={() => review(item.id, 'REJECTED')}>
                <X size={16} aria-hidden="true" /> Rechazar
              </button>
              <button type="button" className="btn-primary" disabled={busy} onClick={() => review(item.id, 'APPROVED')}>
                <Check size={16} aria-hidden="true" /> Aprobar
              </button>
            </div>
          </>}
        </article>)}
      </>}
    </div>
  </div>;
}
