import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { apiFetch, auth, errorMessage, isConnectionError, publicFetch } from '../lib/api';

interface AuthUser {
  id: string;
  email: string;
  name?: string;
  roles: string[];
  permissions: string[];
}

interface AuthContextValue {
  user: AuthUser | null;
  canEdit: boolean;
  canEditNetwork: boolean;
  canEditCustomers: boolean;
  requestPermission: () => void;
  refreshPermissions: () => Promise<void>;
  loading: boolean;
  // true cuando hay una sesión guardada pero el servidor no responde (no se cierra la sesión).
  serverOffline: boolean;
  retryConnection: () => void;
  login: (email: string, password: string) => Promise<void>;
  register: (name: string, email: string, password: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [serverOffline, setServerOffline] = useState(false);
  const [scopes, setScopes] = useState<string[]>([]);
  const [requestOpen, setRequestOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [requestMessage, setRequestMessage] = useState('');
  const [sending, setSending] = useState(false);

  const fetchScopes = useCallback(async () => {
    try {
      const response = await apiFetch('/edit-requests');
      if (!response.ok) throw new Error();
      const data = await response.json();
      setScopes(Array.isArray(data.scopes) ? data.scopes : []);
    } catch { setScopes([]); }
  }, []);
  useEffect(() => {
    if (!user) { setScopes([]); return; }
    void fetchScopes();
    const timer = window.setInterval(() => void fetchScopes(), 15000);
    return () => window.clearInterval(timer);
  }, [user?.id, fetchScopes]);

  const restoreSession = useCallback(async () => {
    const { accessToken } = auth.getTokens();
    if (!accessToken) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch('/auth/me');
      if (res.ok) {
        setUser((await res.json()) as AuthUser);
        setServerOffline(false);
      } else if (res.status === 401 || res.status === 403) {
        // Sesión vencida o inválida: recién aquí se descartan los tokens.
        auth.clearTokens();
        setServerOffline(false);
      } else {
        // Error 5xx: el servidor está en problemas, pero la sesión puede seguir siendo válida.
        setServerOffline(true);
      }
    } catch (error) {
      // Sin conexión: se conserva la sesión y se ofrece reintentar en lugar de expulsar al usuario.
      if (isConnectionError(error)) setServerOffline(true);
      else auth.clearTokens();
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    restoreSession();
  }, [restoreSession]);

  const authenticate = async (path: 'login' | 'register', body: Record<string, string>) => {
    // publicFetch convierte "Failed to fetch" en un mensaje claro de conexión.
    const res = await publicFetch(`/auth/${path}`, { method: 'POST', body: JSON.stringify(body) });

    if (!res.ok) {
      const errorBody = await res.json().catch(() => null);
      throw new Error(errorMessage(errorBody, 'No se pudo completar la operación'));
    }

    const data = await res.json();
    auth.setTokens(data.accessToken, data.refreshToken);
    setServerOffline(false);
    setUser(data.user);
  };

  const login = (email: string, password: string) => authenticate('login', { email, password });

  const register = (name: string, email: string, password: string) =>
    authenticate('register', { name, email, password });

  const logout = () => {
    auth.clearTokens();
    setUser(null);
  };

  const admin = user?.roles.includes('ADMIN') ?? false;
  const canEditNetwork = admin || scopes.some(s => s.startsWith('network.'));
  const canEditCustomers = admin || scopes.some(s => s.startsWith('customers.'));
  const canEdit = canEditNetwork;
  const requestPermission = () => { setRequestMessage(''); setRequestOpen(true); };
  useEffect(() => {
    const open = () => { setRequestMessage('La acción necesita autorización vigente.'); setRequestOpen(true); void fetchScopes(); };
    window.addEventListener('fibermap:permission-required', open);
    return () => window.removeEventListener('fibermap:permission-required', open);
  }, [fetchScopes]);
  const refreshPermissions = useCallback(async () => {
    if (await auth.refreshAccessToken()) {
      const response = await apiFetch('/auth/me');
      if (response.ok) {
        const updated: AuthUser = await response.json();
        setUser(current => current?.id === updated.id ? { ...current, ...updated } : current);
        return;
      }
    }
    throw new Error('No se pudieron actualizar los permisos. Vuelve a iniciar sesión.');
  }, []);

  return (
    <AuthContext.Provider value={{ user, canEdit, canEditNetwork, canEditCustomers, requestPermission, refreshPermissions, loading, serverOffline, retryConnection: restoreSession, login, register, logout }}>
      {children}
      {requestOpen && <div className="permission-overlay" role="presentation"><section className="permission-dialog" role="dialog" aria-modal="true" aria-labelledby="permission-title">
        <h2 id="permission-title">Solicitar permiso de modificación</h2>
        <p>Describe qué necesitas modificar o reparar. Un administrador decidirá qué acciones permitir y por cuánto tiempo.</p>
        <form onSubmit={async event => { event.preventDefault(); if (!reason.trim()) return; setSending(true); setRequestMessage('');
          try { const response = await apiFetch('/edit-requests', { method: 'POST', body: JSON.stringify({ reason: reason.trim() }) }); const data = await response.json(); if (!response.ok) throw new Error(errorMessage(data, 'No se pudo enviar la petición.')); setReason(''); setRequestMessage('Petición enviada al administrador.'); }
          catch (error) { setRequestMessage(error instanceof Error ? error.message : 'No se pudo enviar la petición.'); } finally { setSending(false); } }}>
          <label>Descripción<textarea required maxLength={500} value={reason} onChange={event => setReason(event.target.value)} rows={5} /></label>
          {requestMessage && <p role="status">{requestMessage}</p>}
          <div><button type="button" onClick={() => setRequestOpen(false)}>Cerrar</button><button type="submit" disabled={sending || !reason.trim()}>{sending ? 'Enviando…' : 'Enviar petición'}</button></div>
        </form>
      </section></div>}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth debe usarse dentro de AuthProvider');
  return ctx;
}
