import { useEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { useToast } from './ToastContext';
import {
  leerUltimaActividad,
  marcarActividad,
  borrarActividad,
} from '../utils/actividadSesion';

const INACTIVIDAD_MS = 15 * 60 * 1000;
const AVISO_MS = 60 * 1000;
const INTERVALO_REVISION = 30 * 1000;
const EVENTOS_ACTIVIDAD = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll'];
// `pointermove`/`scroll` se disparan cientos de veces por segundo: sin este
// corte, cada evento rearmaba dos temporizadores y escribía localStorage.
const UMBRAL_REPROGRAMADO = 5 * 1000;

export default function ControlSesion() {
  const { currentUser, logout } = useAuth();
  const { addToast } = useToast();

  const logoutRef = useRef(logout);
  const addToastRef = useRef(addToast);
  useEffect(() => {
    logoutRef.current = logout;
    addToastRef.current = addToast;
  });

  const usuarioId = currentUser?.id;

  useEffect(() => {
    if (!usuarioId) return;

    // Si la sesión volvió tras un cierre, suspensión o tiempo sin usar el sistema
    // y la última actividad superó el límite, se cierra de inmediato.
    const ultima = leerUltimaActividad();
    if (ultima && Date.now() - ultima >= INACTIVIDAD_MS) {
      addToastRef.current('Sesión cerrada por inactividad.', 'info');
      Promise.resolve(logoutRef.current()).catch(() => {});
      return;
    }
    marcarActividad();

    let avisoTimer = null;
    let cierreTimer = null;
    let ultimoProgramado = 0;

    const limpiar = () => {
      if (avisoTimer) clearTimeout(avisoTimer);
      if (cierreTimer) clearTimeout(cierreTimer);
      avisoTimer = null;
      cierreTimer = null;
    };

    const cerrar = () => {
      limpiar();
      borrarActividad();
      addToastRef.current('Sesión cerrada por inactividad.', 'info');
      Promise.resolve(logoutRef.current()).catch(() => {});
    };

    const programar = () => {
      const t = Date.now();
      if (t - ultimoProgramado < UMBRAL_REPROGRAMADO) return;
      ultimoProgramado = t;
      marcarActividad();
      limpiar();
      avisoTimer = setTimeout(() => {
        addToastRef.current(
          'La sesión se cerrará por inactividad en 1 minuto. Muévase o toque la pantalla para permanecer conectado.',
          'warning',
          10000
        );
        cierreTimer = setTimeout(cerrar, AVISO_MS);
      }, INACTIVIDAD_MS - AVISO_MS);
    };

    // Revisión de respaldo: cubre dispositivos o pestañas que suspenden los temporizadores.
    const revisar = () => {
      const guardada = leerUltimaActividad();
      if (guardada && Date.now() - guardada >= INACTIVIDAD_MS) cerrar();
    };

    const actividad = () => programar();

    EVENTOS_ACTIVIDAD.forEach((evento) => {
      window.addEventListener(evento, actividad, { passive: true });
    });
    const vigilante = setInterval(revisar, INTERVALO_REVISION);
    document.addEventListener('visibilitychange', revisar);
    window.addEventListener('focus', revisar);
    programar();

    return () => {
      limpiar();
      clearInterval(vigilante);
      document.removeEventListener('visibilitychange', revisar);
      window.removeEventListener('focus', revisar);
      EVENTOS_ACTIVIDAD.forEach((evento) => {
        window.removeEventListener(evento, actividad);
      });
    };
  }, [usuarioId]);

  return null;
}
