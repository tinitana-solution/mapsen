import { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import EditRequestsPage from './EditRequestsPage';
import UsersAdministration from './UsersAdministration';
import './AdministrationPage.css';

export default function AdministrationPage() {
  const { user } = useAuth();
  const admin = user?.roles.includes('ADMIN') ?? false;
  const [section, setSection] = useState<'requests' | 'users'>('requests');
  return <div className="administration">
    <nav className="administration-tabs" aria-label="Administración">
      <button type="button" aria-current={section === 'requests' ? 'page' : undefined} onClick={() => setSection('requests')}>Peticiones</button>
      {admin && <button type="button" aria-current={section === 'users' ? 'page' : undefined} onClick={() => setSection('users')}>Usuarios</button>}
    </nav>
    <div className="administration-body">
      {section === 'users' && admin ? <UsersAdministration /> : <EditRequestsPage />}
    </div>
  </div>;
}
