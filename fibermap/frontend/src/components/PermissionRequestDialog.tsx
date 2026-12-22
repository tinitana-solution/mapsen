import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { apiFetch, errorMessage } from '../lib/api';
import './PermissionRequestDialog.css';

interface Props {
  onClose: () => void;
  initialMessage?: string;
}

export default function PermissionRequestDialog({ onClose, initialMessage = '' }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const description = useRef<HTMLTextAreaElement>(null);
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState(initialMessage);
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    description.current?.focus();
    return () => { if (element.open) element.close(); };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending || sent || !reason.trim()) return;
    setSending(true);
    setError('');
    setMessage('');
    try {
      const response = await apiFetch('/edit-requests', {
        method: 'POST',
        body: JSON.stringify({ reason: reason.trim() }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(errorMessage(body, 'No se pudo enviar la petición.'));
      setSent(true);
      setMessage('Petición enviada al administrador.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo enviar la petición.');
    } finally {
      setSending(false);
    }
  }

  return createPortal(
    <dialog ref={dialog} className="permission-request-dialog" aria-labelledby="permission-request-title"
      onCancel={event => { event.preventDefault(); if (!sending) onClose(); }}
      onKeyDown={event => event.stopPropagation()}>
      <h2 id="permission-request-title">Solicitar permiso de modificación</h2>
      <p>Describe qué necesitas modificar o reparar. El administrador decidirá qué acciones permitir y por cuánto tiempo.</p>
      <form onSubmit={submit}>
        <label htmlFor="permission-request-description">Descripción de los cambios</label>
        <textarea id="permission-request-description" ref={description} required maxLength={500} rows={5}
          value={reason} disabled={sending || sent}
          placeholder="Por ejemplo, reparar la conexión de la caja NAP del sector norte."
          onChange={event => { setReason(event.target.value); setError(''); }} />
        <small>{reason.length} / 500 caracteres</small>
        {message && <p role="status">{message}</p>}
        {error && <p role="alert">{error}</p>}
        <div className="permission-request-actions">
          <button type="button" className="btn-secondary" disabled={sending} onClick={onClose}>Cerrar</button>
          {!sent && <button type="submit" className="btn-primary" disabled={sending || !reason.trim()}>
            {sending ? 'Enviando…' : 'Enviar petición'}
          </button>}
        </div>
      </form>
    </dialog>,
    document.body,
  );
}
