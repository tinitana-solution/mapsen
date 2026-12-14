import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { Pencil } from 'lucide-react';
import { apiJson } from '../lib/api';
import './EditEntityModal.css';
import './CableRenameButton.css';

interface CableRenameButtonProps {
  cableId: string;
  code: string;
  disabled?: boolean;
  onRename: (cableId: string, code: string) => Promise<void> | void;
}

export default function CableRenameButton({ cableId, code, disabled, onRename }: CableRenameButtonProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);

  const nextCode = draft.trim();
  const canSave = !saving && !disabled && nextCode !== '' && nextCode !== code;
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSave) return;
    setSaving(true);
    setError('');
    try {
      // El nombre que identifica la fibra en el mapa y en todos los dispositivos es Cable.code.
      const updated = await apiJson<{ code: string }>(`/cables/${cableId}`, {
        method: 'PATCH',
        body: JSON.stringify({ code: nextCode }),
      }, 'No se pudo cambiar el nombre de la fibra.');
      await onRename(cableId, updated.code);
      dialog.current?.close();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cambiar el nombre de la fibra.');
    } finally {
      setSaving(false);
    }
  };

  return <>
    <button type="button" className="cable-rename-btn" disabled={disabled} aria-haspopup="dialog"
      aria-label={`Cambiar el nombre de la fibra ${code}`} title="Cambiar el nombre de la fibra"
      onClick={() => { setDraft(code); setError(''); setOpen(true); }}>
      <Pencil size={14} aria-hidden="true" />
    </button>
    {open && createPortal(
      <dialog ref={dialog} className="edit-modal-card cable-rename-dialog" aria-labelledby={titleId}
        onKeyDown={event => event.stopPropagation()}
        onCancel={event => { if (saving) event.preventDefault(); }}
        onClose={() => setOpen(false)}>
        <div className="edit-modal-header"><h3 id={titleId}>Cambiar el nombre de la fibra</h3></div>
        <form className="edit-modal-form" onSubmit={save}>
          <label className="edit-modal-field">
            Nombre de la fibra
            <input value={draft} autoFocus required maxLength={80} disabled={saving}
              onChange={event => { setDraft(event.target.value); setError(''); }} />
          </label>
          <p>El cambio se verá en el mapa y en todos los dispositivos conectados a esta fibra.</p>
          {error && <p role="alert" className="edit-modal-error">{error}</p>}
          <div className="edit-modal-actions">
            <button type="button" className="btn-secondary" disabled={saving} onClick={() => dialog.current?.close()}>Cancelar</button>
            <button type="submit" className="btn-primary" disabled={!canSave}>{saving ? 'Guardando…' : 'Guardar'}</button>
          </div>
        </form>
      </dialog>,
      document.body,
    )}
  </>;
}
