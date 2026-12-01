import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { TbLock } from '../icons';

// M10: pantalla fija para usuarios con sesión pero rol no reconocido o
// sin permiso. En vez de redirigir (que podía formar bucles
// /login → /inicio → /login), se muestra un destino estable.
export default function AccesoDenegado() {
  const { currentUser } = useAuth();
  const destino = currentUser ? '/inicio' : '/';

  return (
    <div
      className="animate-fade-in"
      style={{
        minHeight: '60vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 14,
        textAlign: 'center',
        padding: 24
      }}
    >
      <TbLock size={44} style={{ color: 'var(--color-danger, #ef4444)' }} />
      <h1 style={{ fontSize: 24, margin: 0 }}>Acceso denegado</h1>
      <p style={{ fontSize: 14, color: 'var(--color-text-secondary)', maxWidth: 420, margin: 0 }}>
        Su cuenta no tiene permiso para ver esta sección
        {currentUser?.rol ? ` (rol: ${currentUser.rol})` : ''}.
      </p>
      <Link to={destino} className="btn btn-primary" style={{ marginTop: 4 }}>
        Volver al inicio
      </Link>
    </div>
  );
}
