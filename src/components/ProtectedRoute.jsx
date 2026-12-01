import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import AccesoDenegado from './AccesoDenegado';

export default function ProtectedRoute({ allowedRoles = [], onlyRoles, children, redirectTo = '/' }) {
  const { currentUser, isAdmin, isEncargado, isMecanico, isSuperAdmin } = useAuth();
  const role = isSuperAdmin
    ? 'superadmin'
    : isAdmin
      ? 'admin'
      : isEncargado
        ? 'encargado'
        : isMecanico
          ? 'mecanico'
          : null;

  if (!role) {
    // M10: con sesión pero rol no reconocido no se redirige (rompe el
    // bucle /login → /inicio → /login); sin sesión, al login.
    if (currentUser) return <AccesoDenegado />;
    return <Navigate to="/login" replace />;
  }

  if (onlyRoles) {
    return onlyRoles.includes(role)
      ? children
      : <Navigate to={redirectTo} replace />;
  }

  if (role === 'admin' || role === 'superadmin') {
    return children;
  }

  if (allowedRoles.includes(role)) {
    return children;
  }

  return <Navigate to={redirectTo} replace />;
}
