import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { AuthProvider, useAuth } from './context/AuthContext.tsx'

// Al cambiar de cuenta, descarta las herramientas y formularios de la sesión anterior.
function SessionApp() {
  const { user } = useAuth()
  return <App key={user?.id} />
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AuthProvider>
      <SessionApp />
    </AuthProvider>
  </StrictMode>,
)
