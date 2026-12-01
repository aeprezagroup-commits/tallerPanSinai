import { useEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { useToast } from './ToastContext';

// Guardia global de navegación (Atrás/Adelante del navegador).
//
// useDatosSinGuardar mantiene window.__formulariosSucios > 0 mientras hay
// formularios con datos sin guardar y deja una entrada de respaldo en el
// historial para que el formulario no se desmonte antes de preguntar.
// Aquí sólo se intercepta popstate y se pregunta si hay datos sucios:
// así se protegen todas las rutas con formularios sin avisos falsos en
// pantallas de solo lectura.
export default function GuardiaSalida() {
  const { currentUser } = useAuth();
  const { confirm } = useToast();

  const dialogoAbiertoRef = useRef(false);
  const ultimoIdxRef = useRef(null);
  const confirmRef = useRef(confirm);
  useEffect(() => {
    confirmRef.current = confirm;
  });

  const usuarioId = currentUser?.id;

  useEffect(() => {
    if (ultimoIdxRef.current === null) {
      ultimoIdxRef.current = window.history.state?.idx ?? 0;
    }
  }, [usuarioId]);

  useEffect(() => {
    if (!usuarioId) return;

    const hayDatosSucios = () => (window.__formulariosSucios || 0) > 0;

    const onPop = async (e) => {
      // Navegación silenciosa disparada por useDatosSinGuardar para
      // retirar su entrada de respaldo del historial.
      if (window.__popSilencioso) {
        window.__popSilencioso = false;
        return;
      }
      // Pop originado por una corrección propia de este guard
      // (go(delta) tras el diálogo): sólo se consume la bandera y se
      // actualiza el índice. Nunca se libera por timeout (M4).
      if (window.__popTransaccion) {
        window.__popTransaccion = false;
        ultimoIdxRef.current = e.state?.idx ?? 0;
        return;
      }

      const idx = e.state?.idx ?? 0;
      const haciaAdelante = ultimoIdxRef.current !== null && idx > ultimoIdxRef.current;
      ultimoIdxRef.current = idx;

      // Diálogo abierto: un pop extra (Back rápido) se cancela
      // reposicionando, para no perder la página ni los datos mientras
      // el usuario decide (M2).
      if (dialogoAbiertoRef.current) {
        if (!haciaAdelante) {
          window.__popTransaccion = true;
          window.history.go(1);
        }
        return;
      }
      // Entrada de respaldo del hook: misma ruta, no se perdió nada.
      if (e.state?.__protegidoSalida) return;
      if (haciaAdelante) return;
      if (!hayDatosSucios()) return;

      dialogoAbiertoRef.current = true;
      const salir = await confirmRef.current({
        title: '¿Salir sin guardar?',
        message:
          'Está por salir sin guardar. Si continúa, se perderán los cambios.',
        confirmText: 'Sí, salir',
        cancelText: 'Permanecer aquí',
        danger: true
      });
      dialogoAbiertoRef.current = false;

      // Se compensa desde la posición REAL en la que quedó el historial
      // (idx en el que se abrió el diálogo): si el usuario ya avanzó o
      // retrocedió mientras decidía, el delta evita saltarse páginas.
      const idxActual = window.history.state?.idx ?? 0;
      if (!salir) {
        // Cancelar: si el pop inicial dejó el formulario en la entrada
        // original, se vuelve a la de respaldo (go(1)) para conservar la
        // barrera que hace que el siguiente "Atrás" pregunte antes de
        // salir. Ese pop se ignora solo: su estado lleva __protegidoSalida.
        if (idxActual === idx) window.history.go(1);
        return;
      }
      const destino = idx - 1;
      const delta = destino - idxActual;
      if (delta === 0) return;
      if (destino < 0) {
        // No hay entrada anterior (deep link): no se puede volver; se
        // sale con navegación completa. Se silencia el aviso del
        // navegador porque el usuario ya confirmó "Sí, salir".
        const suciosPrevios = window.__formulariosSucios || 0;
        window.__formulariosSucios = 0;
        try {
          window.location.assign('/');
        } finally {
          window.__formulariosSucios = suciosPrevios;
        }
        return;
      }
      window.__popTransaccion = true;
      window.history.go(delta);
    };

    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [usuarioId]);

  return null;
}
