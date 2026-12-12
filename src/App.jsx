import { lazy } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, Link } from 'react-router-dom';
import Layout from './components/Layout';
import { ToastProvider } from './components/ToastProvider';
import { ThemeProvider } from './context/ThemeProvider';
import { useAuth } from './context/AuthContext';
import { AuthProvider } from './context/AuthProvider';
import ProtectedRoute from './components/ProtectedRoute';
import AdminLayout from './components/AdminLayout';
import CambioPasswordObligatorio from './components/CambioPasswordObligatorio';
import RutaConsolaSoporte from './components/RutaConsolaSoporte';
import ErrorBoundary from './components/ErrorBoundary';
import ControlSesion from './components/ControlSesion';
import GuardiaSalida from './components/GuardiaSalida';
import ActualizadorVersion from './components/ActualizadorVersion';

import Login from './pages/Login';
import Inicio from './pages/Inicio';

// Carga diferida por ruta: sólo Login e Inicio viajan en el bundle inicial;
// el resto de las pantallas se descarga bajo demanda al navegar. Con esto el
// chunk principal baja de ~851 kB a lo indispensable del arranque (el resto
// queda cacheado de forma inmutable tras la primera visita).
const Dashboard = lazy(() => import('./pages/Dashboard'));
const NuevaOrden = lazy(() => import('./pages/NuevaOrden'));
const Ordenes = lazy(() => import('./pages/Ordenes'));
const DetalleOrden = lazy(() => import('./pages/DetalleOrden'));
const Taller = lazy(() => import('./pages/Taller'));
const Historial = lazy(() => import('./pages/Historial'));
const Salida = lazy(() => import('./pages/Salida'));
const Admin = lazy(() => import('./pages/Admin'));
const Catalogos = lazy(() => import('./pages/Catalogos'));
const VehiculoDetalle = lazy(() => import('./pages/VehiculoDetalle'));
const AdminHub = lazy(() => import('./pages/AdminHub'));
const Gastos = lazy(() => import('./pages/Gastos'));
const VehicleStatus = lazy(() => import('./pages/VehicleStatus'));
const SuperAdmin = lazy(() => import('./pages/SuperAdmin'));

export default function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <ToastProvider>
          <Router>
            <ControlSesion />
            <GuardiaSalida />
            <ActualizadorVersion />
            {/* M10: la puerta vive DENTRO del Router; si se activa, sólo se
                reemplazan las rutas y no se desmontan GuardiaSalida,
                ControlSesion ni el historial de navegación. */}
            {/* Contención de fallos de render: un error en cualquier ruta
                muestra una salida recuperable en vez de pantalla en blanco.
                Va dentro del Router para que sus enlaces funcionen. */}
            <ErrorBoundary>
              <PuertaDeSeguridad>
                <Routes>
                <Route path="/" element={<Login />} />
                <Route path="/login" element={<Navigate to="/" replace />} />

                <Route element={<Layout />}>
                  <Route path="/nueva-orden" element={<ProtectedRoute allowedRoles={['admin', 'encargado', 'mecanico']}><NuevaOrden /></ProtectedRoute>} />
                  <Route path="/ordenes" element={<ProtectedRoute allowedRoles={['admin', 'encargado', 'mecanico']}><Ordenes /></ProtectedRoute>} />
                  <Route path="/ordenes/:id" element={<ProtectedRoute allowedRoles={['admin', 'encargado', 'mecanico']}><DetalleOrden /></ProtectedRoute>} />
                  <Route
                    path="/taller"
                    element={
                      <ProtectedRoute allowedRoles={['admin', 'encargado']} redirectTo="/ordenes">
                        <Taller />
                      </ProtectedRoute>
                    }
                  />
                  <Route path="/salida" element={<ProtectedRoute allowedRoles={['admin', 'encargado', 'mecanico']}><Salida /></ProtectedRoute>} />

                  <Route
                    path="/inicio"
                    element={
                      <ProtectedRoute allowedRoles={['admin', 'encargado', 'mecanico']}>
                        <Inicio />
                      </ProtectedRoute>
                    }
                  />

                  <Route
                    path="/admin"
                    element={<ProtectedRoute allowedRoles={['admin']}><AdminLayout /></ProtectedRoute>}
                  >
                    <Route index element={<AdminHub />} />
                    <Route path="reportes" element={<Dashboard />} />
                    <Route path="personal" element={<Admin seccion="personal" />} />
                    <Route path="vehiculos" element={<Admin seccion="vehiculos" />} />
                    <Route path="catalogos" element={<Catalogos />} />
                    <Route path="vehiculos/:placa" element={<VehiculoDetalle />} />
                    <Route path="gastos" element={<Gastos />} />
                    <Route path="historial" element={<Historial />} />
                    <Route path="consulta" element={<VehicleStatus />} />
                  </Route>

                  <Route path="/dashboard" element={<Navigate to="/admin/reportes" replace />} />
                  <Route path="/gastos" element={<Navigate to="/admin/gastos" replace />} />
                  <Route path="/historial" element={<Navigate to="/admin/historial" replace />} />

                  <Route path="/vehiculo" element={<VehicleStatus />} />

                  <Route
                    path="/admin-secreto/bitacora"
                    element={
                      <RutaConsolaSoporte>
                        <SuperAdmin />
                      </RutaConsolaSoporte>
                    }
                  />
                </Route>

                {/* M10: 404 real en vez de rebotar a Login (con sesión
                    Login mandaba a /inicio y el usuario nunca veía error). */}
                <Route path="*" element={<NoEncontrada />} />
              </Routes>
              </PuertaDeSeguridad>
            </ErrorBoundary>
          </Router>
        </ToastProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}

function NoEncontrada() {
  const { currentUser } = useAuth();
  const destino = currentUser ? '/inicio' : '/';
  return (
    <div
      className="animate-fade-in"
      style={{
        minHeight: '70vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 12,
        textAlign: 'center',
        padding: 24
      }}
    >
      <span style={{ fontSize: 64, fontWeight: 800, lineHeight: 1 }}>404</span>
      <h1 style={{ fontSize: 20, margin: 0 }}>Página no encontrada</h1>
      <p style={{ fontSize: 14, color: 'var(--color-text-secondary)', margin: 0 }}>
        La dirección solicitada no existe o fue movida.
      </p>
      <Link to={destino} className="btn btn-primary" style={{ marginTop: 8 }}>
        Volver al inicio
      </Link>
    </div>
  );
}

function PuertaDeSeguridad({ children }) {
  const { currentUser } = useAuth();
  if (currentUser?.debeCambiarPassword) return <CambioPasswordObligatorio />;
  return children;
}
