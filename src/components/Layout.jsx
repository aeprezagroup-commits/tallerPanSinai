import { useState, useEffect, useCallback, Suspense } from 'react';
import { Outlet, Navigate, useNavigate, useLocation } from 'react-router-dom';
import {
  TbPanelLeftClose,
  TbPanelLeftOpen,
  TbSun,
  TbMoon,
  TbCpu,
  TbShieldCheck,
  TbTools,
  TbLogout
} from '../icons';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from './ToastContext';
import { VERSION_TEXT } from '../version';
import CommandPalette from './CommandPalette';
import Sidebar from './Sidebar';

const ANIO_ACTUAL = new Date().getFullYear();

// Fallback de la carga diferida: mismo lenguaje visual que PantallaCarga
// (AuthProvider) para que la transición se sienta parte del sistema.
function CargandoRuta() {
  return (
    <div
      className="animate-fade-in"
      style={{
        minHeight: '50vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 12,
        color: 'var(--color-text-muted)',
        fontFamily: 'system-ui, sans-serif',
        fontSize: 12,
        letterSpacing: '0.16em',
      }}
    >
      <span
        style={{
          width: 26,
          height: 26,
          border: '2px solid var(--color-border)',
          borderTopColor: 'var(--color-accent)',
          borderRadius: '50%',
          animation: 'spin 0.8s linear infinite',
        }}
      />
      CARGANDO…
    </div>
  );
}


export default function Layout() {
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    if (typeof window !== 'undefined') {
      if (window.innerWidth < 768) return false;
      const saved = localStorage.getItem('pan_sinai_sidebar_open');
      if (saved === null) return true;
      try {
        const valor = JSON.parse(saved);
        return typeof valor === 'boolean' ? valor : true;
      } catch {
        return true;
      }
    }
    return true;
  });

  const location = useLocation();

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [location.pathname]);

  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const { currentUser, logout, isAdmin } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { addToast, confirm } = useToast();
  const navigate = useNavigate();

  const handleLogout = useCallback(async () => {
    const salir = await confirm({
      title: '¿Cerrar sesión del sistema?',
      message: `¿Estás seguro de que deseas salir del sistema, ${currentUser?.nombre || ''}?`,
      confirmText: 'Sí, salir del sistema',
      cancelText: 'Permanecer en el sistema',
      danger: true,
      icon: <TbLogout size={28} />
    });
    if (salir) {
      await logout();
      addToast('Sesión finalizada correctamente. ¡Hasta pronto!', 'info');
      navigate('/', { replace: true });
    }
  }, [confirm, currentUser, logout, addToast, navigate]);

  const toggleSidebar = useCallback(() => {
    setSidebarOpen(prev => {
      const next = !prev;
      if (typeof window !== 'undefined' && window.innerWidth >= 768) {
        localStorage.setItem('pan_sinai_sidebar_open', JSON.stringify(next));
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen(prev => !prev);
      }
      if (e.key !== 'Escape') return;
      // Si hay un modal, diálogo o la paleta de comandos abierta, Escape es
      // suyo: no se toca el menú (mismo criterio que ScannerModal).
      if (document.querySelector('.modal-overlay, .modal-backdrop, [role="dialog"]')) return;
      // Tampoco si el foco está en un campo: ahí Escape cierra desplegables o
      // limpia el campo, y no debe minimizar el menú.
      const objetivo = e.target;
      if (
        objetivo &&
        (objetivo.tagName === 'INPUT' ||
          objetivo.tagName === 'TEXTAREA' ||
          objetivo.tagName === 'SELECT' ||
          objetivo.isContentEditable)
      ) return;
      // Escape alterna: minimiza si está abierto y lo vuelve a mostrar si
      // estaba cerrado (antes sólo minimizaba).
      toggleSidebar();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [toggleSidebar]);

  const closeSidebar = useCallback(() => {
    setSidebarOpen(false);
    if (typeof window !== 'undefined' && window.innerWidth >= 768) {
      localStorage.setItem('pan_sinai_sidebar_open', JSON.stringify(false));
    }
  }, []);

  const cerrarPaleta = useCallback(() => setCommandPaletteOpen(false), []);

  if (!currentUser) {
    return <Navigate to="/" replace />;
  }

  return (
    <div className="app-layout">
      <div
        className={`sidebar-overlay ${sidebarOpen ? 'active' : ''}`}
        onClick={closeSidebar}
      />

      <Sidebar sidebarOpen={sidebarOpen} />

      <main className={`main-content ${sidebarOpen ? 'sidebar-visible' : 'sidebar-collapsed'}`}>
        <header className="enterprise-topbar">
          <div className="topbar-left" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              className="topbar-sidebar-toggle-btn"
              onClick={toggleSidebar}
              title={sidebarOpen ? "Ocultar menú lateral (pantalla completa) · tecla Esc" : "Mostrar menú lateral · tecla Esc"}
              aria-label="Alternar menú lateral"
              aria-expanded={sidebarOpen}
            >
              {sidebarOpen ? <TbPanelLeftClose size={17} /> : <TbPanelLeftOpen size={17} />}
            </button>
          </div>

          <div className="hide-mobile" style={{ display: 'flex', alignItems: 'center' }}>
            <span style={{
              fontSize: 11,
              fontWeight: 800,
              letterSpacing: 0.5,
              padding: '4px 12px',
              borderRadius: 'var(--radius-sm)',
              background: isAdmin ? 'var(--color-accent-light)' : 'rgba(134,153,46,0.14)',
              color: 'var(--color-accent)',
              border: `1px solid ${isAdmin ? 'rgba(134, 153, 46, 0.35)' : 'rgba(134,153,46,0.35)'}`,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6
            }}>
              {isAdmin ? (
                <><TbShieldCheck style={{ marginRight: 4 }} />CONSOLA ADMINISTRACIÓN GENERAL</>
              ) : (
                <><TbTools style={{ marginRight: 4 }} />MÓDULO MECÁNICOS / TÉCNICOS</>
              )}
            </span>
          </div>

          <div className="topbar-right">
            <button
              type="button"
              className="topbar-icon-btn"
              onClick={toggleTheme}
              title="Cambiar tema"
              style={{ transition: 'all 0.22s cubic-bezier(0.16, 1, 0.3, 1)' }}
            >
              {theme === 'dark' ? <TbSun /> : <TbMoon />}
            </button>

            <button
              type="button"
              className="topbar-icon-btn hide-on-phone"
              onClick={() => setCommandPaletteOpen(true)}
              title="Centro de Comandos (Ctrl + K)"
              style={{ transition: 'all 0.22s cubic-bezier(0.16, 1, 0.3, 1)' }}
            >
              <TbCpu />
            </button>

            <div className="topbar-operator-chip" title={`Usuario activo: ${currentUser?.nombre || 'Personal'}`}
              style={{ transition: 'all 0.25s cubic-bezier(0.16, 1, 0.3, 1)' }}
            >
              <div
                className="chip-avatar"
                style={{
                  background: isAdmin ? 'linear-gradient(135deg, var(--color-accent), var(--color-accent-hover))' : 'linear-gradient(135deg, var(--color-accent), var(--color-accent-hover))',
                  boxShadow: '0 2px 8px rgba(0, 0, 0, 0.15)',
                  transition: 'transform 0.25s cubic-bezier(0.34, 1.56, 0.64, 1)'
                }}
              >
                {currentUser ? currentUser.nombre.slice(0, 2).toUpperCase() : 'PS'}
              </div>
              <div className="chip-meta">
                <span className="chip-name">{currentUser?.nombre?.split(' ')[0] || 'Operador'}</span>
                <span className="chip-role" style={{ color: 'var(--color-accent)' }}>
                  {currentUser?.rol?.toUpperCase() || 'PERSONAL'}
                </span>
              </div>
            </div>

            <button
              type="button"
              className="topbar-icon-btn"
              onClick={handleLogout}
              title="Cerrar sesión / Salir del sistema"
              style={{
                color: '#ef4444',
                background: 'rgba(239, 68, 68, 0.08)',
                border: '1px solid rgba(239, 68, 68, 0.2)',
                transition: 'all 0.22s cubic-bezier(0.16, 1, 0.3, 1)'
              }}
              onMouseEnter={e => {
                e.currentTarget.style.background = 'rgba(239, 68, 68, 0.2)';
                e.currentTarget.style.transform = 'scale(1.06)';
                e.currentTarget.style.boxShadow = '0 4px 14px rgba(239, 68, 68, 0.25)';
              }}
              onMouseLeave={e => {
                e.currentTarget.style.background = 'rgba(239, 68, 68, 0.08)';
                e.currentTarget.style.transform = 'scale(1)';
                e.currentTarget.style.boxShadow = 'none';
              }}
            >
              <TbLogout size={16} />
            </button>


          </div>
        </header>

        <div className="page-body-container">
          <div key={location.pathname} className="route-transition-wrapper">
            {/* El Suspense vive AQUÍ y no en App.jsx: al envolver sólo el
                Outlet, el sidebar y el topbar siguen montados mientras se
                descarga el chunk de la ruta y el menú nunca parpadea. */}
            <Suspense fallback={<CargandoRuta />}>
              <Outlet />
            </Suspense>
          </div>
        </div>

        <footer style={{
          marginTop: 'auto',
          padding: '12px 24px',
          borderTop: '1px solid var(--color-border)',
          textAlign: 'center',
          fontSize: 11,
          color: 'var(--color-text-muted)',
          letterSpacing: 0.4
        }}>
          Pan Sinaí &copy; {ANIO_ACTUAL} • AE PREZA GROUP • {VERSION_TEXT}
        </footer>
      </main>

      <CommandPalette
        isOpen={commandPaletteOpen}
        onClose={cerrarPaleta}
      />

    </div>
  );
}
