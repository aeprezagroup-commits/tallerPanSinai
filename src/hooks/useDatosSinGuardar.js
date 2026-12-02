import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';

export const AVISO_DATOS_SIN_GUARDAR =
  'Hay datos sin guardar. Si sale, se perderá lo escrito. ¿Salir?';

const ESPERA_RETIRAR_MARCADOR = 200;

/**
 * Navegación programática protegida (B2).
 *
 * El listener de `useDatosSinGuardar` sólo intercepta clics en `<a href>`; las
 * llamadas a `navigate()` (BotonVolver, CommandPalette, …) se escapaban sin
 * preguntar. Esta utilidad centraliza el aviso y retira la entrada de respaldo
 * antes de navegar, para que "Atrás" no caiga dos veces en la misma página.
 *
 * @param {object} p
 * @param {(to: string) => void} p.navigate Navegador de React Router.
 * @param {string} p.destino Ruta de destino.
 * @param {Function} [p.confirmar] Confirm modal del ToastProvider.
 * @param {string} [p.mensaje] Texto alternativo del aviso.
 * @returns {Promise<boolean>} true si se navegó (o no había nada sin guardar).
 */
export async function navegarProtegido({ navigate, destino, confirmar, mensaje }) {
  const sucios = (window.__formulariosSucios || 0) > 0;

  if (sucios) {
    const texto = mensaje || AVISO_DATOS_SIN_GUARDAR;
    let ok = false;
    if (typeof confirmar === 'function') {
      try {
        ok = await confirmar({
          title: '¿Salir?',
          message: texto,
          confirmText: 'Sí, salir',
          cancelText: 'Seguir aquí'
        });
      } catch {
        ok = false;
      }
    } else {
      ok = window.confirm(texto);
    }
    if (!ok) return false;
  }

  if (window.history.state?.__protegidoSalida) {
    // Se retira primero la entrada de respaldo (go(-1)) y sólo después se
    // navega; el pop se ignora solo gracias a __popSilencioso.
    window.__popSilencioso = true;
    let resuelto = false;
    const alRetirar = () => {
      if (resuelto) return;
      resuelto = true;
      window.removeEventListener('popstate', alRetirar);
      clearTimeout(reloj);
      window.__popSilencioso = false;
      navigate(destino);
    };
    const reloj = setTimeout(alRetirar, 500);
    window.addEventListener('popstate', alRetirar);
    window.history.go(-1);
    return true;
  }

  navigate(destino);
  return true;
}

export default function useDatosSinGuardar(activo, confirmar, mensaje) {
  const navigate = useNavigate();
  const texto = mensaje || AVISO_DATOS_SIN_GUARDAR;
  const confirmarRef = useRef(confirmar);
  useEffect(() => {
    confirmarRef.current = confirmar;
  }, [confirmar]);

  useEffect(() => {
    if (!activo) return undefined;

    window.__formulariosSucios = (window.__formulariosSucios || 0) + 1;

    // Si había una retirada pendiente de la entrada de respaldo, el
    // formulario volvió a ensuciarse: se cancela.
    if (window.__retiradaMarcadorPendiente) {
      clearTimeout(window.__retiradaMarcadorPendiente);
      window.__retiradaMarcadorPendiente = null;
    }

    // Entrada de respaldo en el historial: si el usuario pulsa "Atrás",
    // la primera pulsación cae en esta misma página (el formulario no se
    // desmonta y conserva lo escrito) y GuardiaSalida puede preguntar
    // antes de perder los datos.
    const urlCapturada = window.location.href;
    try {
      if (!window.history.state?.__protegidoSalida) {
        window.history.pushState(
          { ...(window.history.state || {}), __protegidoSalida: true },
          '',
          window.location.href
        );
      }
    } catch {
      // Sin entrada de respaldo: peor caso, el aviso llega tarde.
    }

    const avisarAlNavegador = (e) => {
      if (window.__recargaVersion) return;
      e.preventDefault();
      e.returnValue = '';
    };

    const alHacerClic = (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const enlace = e.target instanceof Element ? e.target.closest('a[href]') : null;
      if (!enlace || enlace.target === '_blank' || enlace.hasAttribute('download')) return;
      const href = (enlace.getAttribute('href') || '').trim();
      if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) return;

      let destino;
      try {
        destino = new URL(enlace.href, window.location.href);
      } catch {
        return;
      }
      if (destino.origin !== window.location.origin) return;
      if (destino.pathname + destino.search === window.location.pathname + window.location.search) return;

      e.preventDefault();
      e.stopPropagation();

      const ir = () => {
        const urlDestino = destino.pathname + destino.search + destino.hash;
        // Si esta página quedó con la entrada de respaldo, se retira
        // primero (go(-1)) para que "Atrás" no caiga dos veces en la
        // misma página después de salir.
        if (window.history.state?.__protegidoSalida) {
          window.__popSilencioso = true;
          const alRetirar = () => {
            window.removeEventListener('popstate', alRetirar);
            clearTimeout(reloj);
            window.__popSilencioso = false;
            navigate(urlDestino);
          };
          const reloj = setTimeout(() => {
            window.removeEventListener('popstate', alRetirar);
            window.__popSilencioso = false;
            navigate(urlDestino);
          }, 500);
          window.addEventListener('popstate', alRetirar);
          window.history.go(-1);
          return;
        }
        navigate(urlDestino);
      };

      const confirmar = confirmarRef.current;
      if (typeof confirmar === 'function') {
        confirmar({
          title: '¿Salir?',
          message: texto,
          confirmText: 'Sí, salir',
          cancelText: 'Seguir aquí',
        })
          .then(ok => { if (ok) ir(); })
          .catch(() => {});
      } else if (window.confirm(texto)) {
        ir();
      }
    };

    window.addEventListener('beforeunload', avisarAlNavegador);
    document.addEventListener('click', alHacerClic, true);
    return () => {
      window.__formulariosSucios = Math.max(0, (window.__formulariosSucios || 1) - 1);
      window.removeEventListener('beforeunload', avisarAlNavegador);
      document.removeEventListener('click', alHacerClic, true);

      // Si la página queda limpia y con la entrada de respaldo, se retira
      // a los instantes para que "Atrás" funcione a la primera.
      if (
        window.__formulariosSucios === 0 &&
        window.history.state?.__protegidoSalida &&
        window.location.href === urlCapturada
      ) {
        window.__retiradaMarcadorPendiente = setTimeout(() => {
          window.__retiradaMarcadorPendiente = null;
          if (
            window.__formulariosSucios === 0 &&
            window.history.state?.__protegidoSalida &&
            window.location.href === urlCapturada
          ) {
            window.history.go(-1);
          }
        }, ESPERA_RETIRAR_MARCADOR);
      }
    };
  }, [activo, texto, navigate]);
}
