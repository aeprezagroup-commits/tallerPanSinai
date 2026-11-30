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

  const ignorarPopsRef = useRef(false);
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

      const idx = e.state?.idx ?? 0;
      const haciaAdelante = ultimoIdxRef.current !== null && idx > ultimoIdxRef.current;
      ultimoIdxRef.current = idx;

      if (ignorarPopsRef.current) {
        ignorarPopsRef.current = false;
        return;
      }
      // Entrada de respaldo del hook: misma ruta, no se perdió nada.
      if (e.state?.__protegidoSalida) return;
      if (haciaAdelante) return;
      if (dialogoAbiertoRef.current) return;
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

      ignorarPopsRef.current = true;
      const idxEnPregunta = idx;
      if (salir) {
        window.history.go(-1);
        setTimeout(() => {
          if ((window.history.state?.idx ?? 0) === idxEnPregunta) {
            ignorarPopsRef.current = false;
          }
        }, 300);
      } else {
        window.history.go(1);
      }
    };

    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [usuarioId]);

  return null;
}
