import BotonVolver from '../components/BotonVolver';
import { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import { normalizarPlaca } from '../utils/placas';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import {
  TbClipboardList,
  TbUpload,
  TbDeviceFloppy,
  TbX,
  TbCircleCheck,
  TbCheck,
  TbLock,
  TbAlertTriangle,
  TbTrash,
  TbPlus,
} from '../icons';
import { crearOrden, buscarPorPlaca, formatoOT } from '../firebase/ordenesService';
import { ordenarOrdenes } from '../utils/ordenarOrdenes';
import { ESTADOS_CONFIG } from '../constants/estadosConfig';
import { useToast } from '../components/ToastContext';
import { buscarVehiculoCatalogo, obtenerConductores } from '../services/vehiculosService';
import { AREAS_SELECT } from '../constants/areas';
import {
  GRUPOS_MANTENIMIENTO,
  MOTIVOS_INGRESO,
  obtenerTareasMantenimiento,
  obtenerTareasReparacion
} from '../services/catalogoTareasService';
import { obtenerMecanicosActivos } from '../services/usuariosService';
import { useAuth } from '../context/AuthContext';
import { obtenerFotosBase, guardarFotosBase, LADOS_VEHICULO } from '../services/fotosVehiculoService';
import ScannerModal from '../components/ScannerModal';
import IconoMascara from '../components/IconoMascara';
import Foto from '../components/Foto';
import VisorFoto from '../components/VisorFoto';
import useDatosSinGuardar, { AVISO_DATOS_SIN_GUARDAR } from '../hooks/useDatosSinGuardar';
import { formatearMiles, formatoKmEntrada, soloDigitos, filtrarCantidad, filtrarTexto } from '../utils/formato';
import CameraModal from '../components/CameraModal';
import { archivoAJPEG, esFotoHeic, detalleFoto } from '../utils/imagenUtils';
import { hashArchivo, ladoRepetido, mensajeParaOperario } from '../utils/integridadFotos';

function construirActividades(tareas, mecanico = '', areaDefault = 'General') {
  return tareas.map((t, i) => ({
    id: `act-${Date.now().toString(36)}-${i + 1}`,
    descripcion: t.descripcion,
    area: t.area || areaDefault,
    mecanicoAsignado: mecanico,
    estado: 'pendiente',
    tiempoEstimadoMinutos: t.tiempoEstimadoMinutos || 60,
    tiempoRealMinutos: 0,
    observaciones: ''
  }));
}

const ESTADOS_EN_TALLER = [
  'ingresado', 'pendiente_diagnostico', 'en_proceso', 'esperando_repuestos',
  'pendiente_autorizacion', 'pausado', 'finalizado', 'listo_entrega'
];

const etiquetaEstadoOrden = (estado) =>
  ESTADOS_CONFIG[estado]?.label || String(estado || '').replace(/_/g, ' ');

const FOTOS_PERIMETRAL = [
  { key: 'frontal', num: 1, label: 'Frontal', tag: 'Frente', titulo: 'Foto Frontal', hint: 'Frente y parrilla', alt: 'Vista Frontal' },
  { key: 'lateralIzquierdo', num: 2, label: 'Lateral Izquierdo', tag: 'Conductor', titulo: 'Costado Izq.', hint: 'Lado del motorista', alt: 'Lateral Izquierdo' },
  { key: 'lateralDerecho', num: 3, label: 'Lateral Derecho', tag: 'Acompañante', titulo: 'Costado Der.', hint: 'Lado del copiloto', alt: 'Lateral Derecho' },
  { key: 'trasera', num: 4, label: 'Vista Trasera', tag: 'Posterior', titulo: 'Foto Trasera', hint: 'Compuerta / Baúl', alt: 'Vista Trasera' },
];

export default function NuevaOrden() {
  const navigate = useNavigate();
  const location = useLocation();
  const { addToast, confirm } = useToast();
  const { currentUser, isAdmin: esAdmin } = useAuth();
  const esMecanico = currentUser?.rol === 'mecanico';

  const [loading, setLoading] = useState(false);
  const [modoAtencion, setModoAtencion] = useState('taller');
  const [isScannerOpen, setIsScannerOpen] = useState(false);
  const tipoAtencionRef = useRef(null);
  const datosVehiculoRef = useRef(null);
  const seccionRecepcionRef = useRef(null);
  const seccionMotivoRef = useRef(null);
  const seccionTareasRef = useRef(null);
  const seccionFotosRef = useRef(null);
  const botonGuardarRef = useRef(null);
  const enviandoRef = useRef(false);
  const urlPorLadoRef = useRef({});
  // Huellas de las fotos elegidas en esta sesión y de las ya guardadas en la
  // base: impiden que la misma imagen ocupe dos costados de la unidad.
  const hashesNuevosRef = useRef({});
  const hashesBaseRef = useRef({});

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const [vehiculoDetectado, setVehiculoDetectado] = useState(null);
  const [ordenActiva, setOrdenActiva] = useState(null);
  const [historialPrevio, setHistorialPrevio] = useState([]);
  const [mecanicos, setMecanicos] = useState(() => obtenerMecanicosActivos());
  const [conductores, setConductores] = useState(() => obtenerConductores());
  // Se refrescan al crearse/borrarse usuarios y al cambiar la flota: sin esto
  // los select de receptor/encargado y el datalist de conductores quedaban con
  // nombres dados de baja o ignoraban a los recién creados hasta recargar.
  useEffect(() => {
    const refrescar = () => {
      setMecanicos(obtenerMecanicosActivos());
      setConductores(obtenerConductores());
    };
    window.addEventListener('pan_sinai_users_updated', refrescar);
    window.addEventListener('pan_sinai_vehicles_updated', refrescar);
    return () => {
      window.removeEventListener('pan_sinai_users_updated', refrescar);
      window.removeEventListener('pan_sinai_vehicles_updated', refrescar);
    };
  }, []);
  const [fechaIngresoTexto] = useState(() => new Date().toLocaleString('es-SV'));
  const [servicioMantenimiento, setServicioMantenimiento] = useState('');
  const [tareasMarcadas, setTareasMarcadas] = useState(() => new Set());
  const [tareasManuales, setTareasManuales] = useState([]);
  const [nuevaActividad, setNuevaActividad] = useState('');
  const [tareasOmitidasMotivos, setTareasOmitidasMotivos] = useState({});

  const [fotosLados, setFotosLados] = useState({
    frontal: '',
    lateralIzquierdo: '',
    lateralDerecho: '',
    trasera: ''
  });
  const [fotosLadosNuevas, setFotosLadosNuevas] = useState({});
  const [camaraLado, setCamaraLado] = useState('');
  const [ladoProcesando, setLadoProcesando] = useState('');
  const [textoProceso, setTextoProceso] = useState('Procesando…');
  const [menuFotoLado, setMenuFotoLado] = useState('');
  const [visor, setVisor] = useState(null);

  const [form, setForm] = useState({
    placa: '',
    marca: '',
    modelo: '',
    numMotor: '',
    vin: '',
    anio: '',
    kilometraje: '',
    departamento: 'San Salvador',
    ruta: 'Ruta 01 - San Salvador Centro & Escalerón',
    conductorEntrega: '',
    mecanicoReceptor: '',
    diagnosticoInicial: '',
    motivoIngreso: '',
    tipoTrabajo: 'Reparación',
    mecanicoAsignado: '',
    tiempoEstimadoHoras: ''
  });
  const [areasSeleccionadas, setAreasSeleccionadas] = useState(() => new Set());

  const hayDatosSinGuardar = Boolean(
    form.placa ||
    form.motivoIngreso ||
    form.kilometraje ||
    form.diagnosticoInicial ||
    form.tiempoEstimadoHoras ||
    (form.conductorEntrega && form.conductorEntrega !== (vehiculoDetectado?.conductorHabitual || '')) ||
    (form.mecanicoReceptor && form.mecanicoReceptor !== (currentUser?.nombre || '')) ||
    tareasMarcadas.size ||
    tareasManuales.length ||
    Boolean(nuevaActividad.trim()) ||
    areasSeleccionadas.size ||
    Object.values(fotosLadosNuevas).some(Boolean)
  );
  useDatosSinGuardar(hayDatosSinGuardar, confirm);

  const cargarBaseFotos = useCallback(async (placa) => {
    try {
      const base = await obtenerFotosBase(placa);
      hashesBaseRef.current = base?.hashes || {};
      hashesNuevosRef.current = {};
      setFotosLados({
        frontal: base.frontal || '',
        lateralIzquierdo: base.lateralIzquierdo || '',
        lateralDerecho: base.lateralDerecho || '',
        trasera: base.trasera || ''
      });
      setFotosLadosNuevas({});
    } catch (e) {
      console.warn('Error cargando base fotográfica:', e);
    }
  }, []);

  const placaURL = new URLSearchParams(location.search).get('placa') || '';
  const claveAsistencia = modoAtencion === 'asistencia' && currentUser?.nombre
    ? `${currentUser.nombre}|${esMecanico}`
    : '';
  const claveReceptor = currentUser?.nombre
    ? `${currentUser.nombre}|${esMecanico ? 'm' : 'n'}`
    : '';

  const [placaURLPrevia, setPlacaURLPrevia] = useState(null);
  const [asistenciaPrevia, setAsistenciaPrevia] = useState(null);
  const [receptorPrevio, setReceptorPrevio] = useState(null);

  if (placaURLPrevia !== placaURL) {
    setPlacaURLPrevia(placaURL);
    if (placaURL) {
      setForm(prev => ({ ...prev, placa: normalizarPlaca(placaURL) }));
      const v = buscarVehiculoCatalogo(placaURL);
      if (v) {
        setVehiculoDetectado(v);
        setForm(prev => ({
          ...prev,
          marca: v.marca || prev.marca,
          modelo: v.modelo || prev.modelo,
          numMotor: v.numMotor || prev.numMotor,
          vin: v.vin || prev.vin,
          anio: v.anio || prev.anio,
          departamento: v.departamento || prev.departamento,
          ruta: v.ruta || prev.ruta,
          conductorEntrega: v.conductorHabitual || prev.conductorEntrega
        }));
      }
    }
  }

  if (asistenciaPrevia !== claveAsistencia) {
    setAsistenciaPrevia(claveAsistencia);
    if (claveAsistencia) {
      setForm(prev => ({
        ...prev,
        mecanicoAsignado: esMecanico
          ? (prev.mecanicoAsignado || currentUser.nombre)
          : (prev.mecanicoAsignado === currentUser?.nombre ? '' : prev.mecanicoAsignado),
        mecanicoReceptor: esMecanico
          ? (prev.mecanicoReceptor || currentUser.nombre)
          : (prev.mecanicoReceptor === currentUser.nombre ? '' : prev.mecanicoReceptor)
      }));
    }
  }

  if (receptorPrevio !== claveReceptor) {
    setReceptorPrevio(claveReceptor);
    if (claveReceptor) {
      setForm(prev => {
        if (esMecanico) {
          if (prev.mecanicoReceptor === currentUser.nombre) return prev;
          return { ...prev, mecanicoReceptor: currentUser.nombre };
        }
        return prev.mecanicoReceptor ? prev : { ...prev, mecanicoReceptor: currentUser.nombre };
      });
    }
  }

  useEffect(() => {
    if (!placaURL) return undefined;
    (() => { cargarBaseFotos(placaURL); })();
    return undefined;
  }, [placaURL, cargarBaseFotos]);

  useEffect(() => {
    if (!claveAsistencia) return;
    addToast(
      esMecanico
        ? `Asistencia en sitio: orden autoasignada a ${currentUser?.nombre}`
        : 'Asistencia en sitio: indique el técnico',
      'info'
    );
  }, [claveAsistencia, esMecanico, currentUser?.nombre, addToast]);


  const aplicarAutocompletado = async (placaABuscar) => {
    setOrdenActiva(null);
    cargarBaseFotos(placaABuscar);
    const vehiculo = buscarVehiculoCatalogo(placaABuscar);
    if (vehiculo) {
      setVehiculoDetectado(vehiculo);
      setForm(prev => ({
        ...prev,
        placa: vehiculo.placa,
        marca: vehiculo.marca || '',
        modelo: vehiculo.modelo || '',
        numMotor: vehiculo.numMotor || '',
        vin: vehiculo.vin || '',
        anio: vehiculo.anio || '',
        departamento: vehiculo.departamento || prev.departamento,
        ruta: vehiculo.ruta || prev.ruta,
        conductorEntrega: vehiculo.conductorHabitual || prev.conductorEntrega
      }));
      addToast(`Vehículo detectado: ${vehiculo.departamento} (${vehiculo.ruta}).`, 'success');
    } else {
      setVehiculoDetectado(null);
    }

    setTimeout(() => {
      (vehiculo ? tipoAtencionRef : datosVehiculoRef).current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 350);

    try {
      const previas = await buscarPorPlaca(placaABuscar);
      if (previas && previas.length > 0) {
        // La consulta no garantiza orden (where sin orderBy), así que se ordena
        // aquí: [0] es lo que se muestra como "Kilometraje anterior" y
        // "Último ingreso", y podía corresponder a una visita vieja.
        const previasOrdenadas = ordenarOrdenes(previas);
        setHistorialPrevio(previasOrdenadas);
        const abierta = previasOrdenadas.find(o => ESTADOS_EN_TALLER.includes(o.estado));
        if (abierta) {
          setOrdenActiva(abierta);
          addToast(
            `La placa ${placaABuscar} ya está en el taller con la orden ${formatoOT(abierta)}.`,
            'error',
            9000
          );
        } else if (previasOrdenadas[0].kilometraje) {
          addToast(`Se encontraron ${previasOrdenadas.length} ingresos previos de esta unidad.`, 'info');
        }
      } else {
        setHistorialPrevio([]);
      }
    } catch (err) {
      console.warn('Error buscando historial previo:', err);
      // Sin limpiar, el expediente de la placa anterior seguía en pantalla y
      // atribuía el km y la falla de otra unidad a la recién escaneada.
      setHistorialPrevio([]);
    }
  };

  const handleScanSuccess = (placaEscaneada) => {
    setForm(prev => ({ ...prev, placa: placaEscaneada }));
    aplicarAutocompletado(placaEscaneada);
  };

  const handleChange = (e) => {
    const { name } = e.target;
    let value = e.target.value;
    if (name === 'kilometraje') value = soloDigitos(value);
    else if (name === 'conductorEntrega') value = filtrarTexto(value);
    else if (name === 'tiempoEstimadoHoras') value = filtrarCantidad(value);
    setForm(prev => ({ ...prev, [name]: value }));
  };

  const opcionesReceptor = [...new Set([...mecanicos, form.mecanicoReceptor].filter(Boolean))];
  const opcionesEncargado = [...new Set([...mecanicos, form.mecanicoAsignado].filter(Boolean))];

  const guardarFotoLado = async (lado, file) => {
    if (!file) return;

    // Estado inmediato: mientras se decodifica/valida la foto (puede tardar
    // en el celular) la tarjeta muestra "Procesando…" en lugar de no responder.
    setLadoProcesando(lado);
    setTextoProceso('Procesando…');
    try {
      // En HEIC la conversión es lo más lento: se avisa en la tarjeta.
      if (await esFotoHeic(file)) setTextoProceso('Convirtiendo HEIC…');
      const fileJPEG = await archivoAJPEG(file);
      const hash = await hashArchivo(fileJPEG);
      const repetidaEn = ladoRepetido(
        hash,
        { ...hashesBaseRef.current, ...hashesNuevosRef.current },
        lado,
      );
      if (repetidaEn) {
        const etiqueta =
          FOTOS_PERIMETRAL.find((l) => l.key === repetidaEn)?.label || repetidaEn;
        addToast(
          `Esta imagen ya está en ${etiqueta}: cada costado necesita la suya.`,
          'error',
        );
        return;
      }
      hashesNuevosRef.current = { ...hashesNuevosRef.current, [lado]: hash };
      const url = URL.createObjectURL(fileJPEG);
      const previa = urlPorLadoRef.current[lado];
      if (previa) {
        try { URL.revokeObjectURL(previa); } catch { }
      }
      urlPorLadoRef.current[lado] = url;
      setFotosLados(prev => ({ ...prev, [lado]: url }));
      setFotosLadosNuevas(prev => ({ ...prev, [lado]: fileJPEG }));
    } catch (err) {
      console.error(err);
      addToast(
        mensajeParaOperario(
          err,
          `No se pudo procesar la imagen seleccionada (${detalleFoto(file)}). Intente con otra foto.`,
        ),
        'error',
      );
    } finally {
      setLadoProcesando('');
    }
  };

  const handleFotoLadoChange = (lado, e) => {
    const archivo = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!archivo) return; // selector cancelado
    guardarFotoLado(lado, archivo).catch(err => {
      console.error(err);
      addToast(`No se pudo procesar la imagen seleccionada (${detalleFoto(archivo)}). Intente con otra foto.`, 'error');
    });
  };

  const handleQuitarFotoLado = (lado) => {
    const previa = urlPorLadoRef.current[lado];
    if (previa) {
      try { URL.revokeObjectURL(previa); } catch { /* ya revocada */ }
      delete urlPorLadoRef.current[lado];
    }
    setFotosLados(prev => ({ ...prev, [lado]: '' }));
    setFotosLadosNuevas(prev => ({ ...prev, [lado]: '' }));
    delete hashesNuevosRef.current[lado];
  };

  useEffect(() => () => {
    Object.values(urlPorLadoRef.current).forEach((u) => {
      try { URL.revokeObjectURL(u); } catch { /* ya revocada */ }
    });
    urlPorLadoRef.current = {};
  }, []);

  const modoMantenimiento = form.tipoTrabajo === 'Mantenimiento';
  const areasArr = [...areasSeleccionadas];
  const areaPrincipalTexto = areasArr.join(', ');
  const areaPorDefecto = modoMantenimiento
    ? 'Mantenimiento'
    : modoAtencion === 'asistencia'
      ? 'Asistencia'
      : 'General';
  const areaDefecto = areasArr[0] || areaPorDefecto;
  const tareasCatalogo = (() => {
    if (modoMantenimiento) {
      return servicioMantenimiento ? obtenerTareasMantenimiento(servicioMantenimiento) : [];
    }
    return areasSeleccionadas.size
      ? obtenerTareasReparacion().filter(t => areasSeleccionadas.has(t.area))
      : [];
  })();

  const tareasFinales = [
    ...tareasCatalogo.filter(t => tareasMarcadas.has(t.id)),
    ...tareasManuales
  ];

  const tareasOmitidasFinales = modoMantenimiento
    ? tareasCatalogo
      .filter(t => !tareasMarcadas.has(t.id))
      .map(t => ({
        id: t.id,
        descripcion: t.descripcion,
        area: t.area,
        motivo: (tareasOmitidasMotivos[t.id] || '').trim()
      }))
    : [];

  const alternarTarea = (id) => {
    const estabaMarcada = tareasMarcadas.has(id);
    setTareasMarcadas(prev => {
      const next = new Set(prev);
      if (estabaMarcada) next.delete(id); else next.add(id);
      return next;
    });
    if (!estabaMarcada) {
      setTareasOmitidasMotivos(prev => {
        if (!(id in prev)) return prev;
        const { [id]: _quitado, ...resto } = prev;
        return resto;
      });
    }
  };

  const marcarTodas = (marcar) => {
    setTareasMarcadas(prev => {
      const next = new Set(prev);
      tareasCatalogo.forEach(t => { if (marcar) next.add(t.id); else next.delete(t.id); });
      return next;
    });
    if (marcar) setTareasOmitidasMotivos({});
  };

  const marcarMotivoOmitida = (id, texto) => {
    setTareasOmitidasMotivos(prev => ({ ...prev, [id]: texto }));
  };

  const agregarActividadManual = () => {
    const desc = nuevaActividad.trim();
    if (!desc) {
      addToast('Escribe una descripción antes de agregar la actividad', 'warning');
      return;
    }
    setTareasManuales(prev => [
      ...prev,
      { id: `manual-${Date.now()}-${prev.length}`, descripcion: desc, area: areaDefecto }
    ]);
    setNuevaActividad('');
  };

  const quitarActividadManual = (id) => {
    setTareasManuales(prev => prev.filter(a => a.id !== id));
  };

  const motivoTopAntesRef = useRef(null);

  const seleccionarMotivo = (motivo) => {
    motivoTopAntesRef.current = seccionMotivoRef.current
      ? seccionMotivoRef.current.getBoundingClientRect().top
      : null;
    setForm(prev => ({
      ...prev,
      motivoIngreso: motivo.id,
      tipoTrabajo: motivo.modo === 'mantenimiento' ? 'Mantenimiento' : 'Reparación'
    }));
    setServicioMantenimiento('');
    setAreasSeleccionadas(new Set());
    setTareasMarcadas(new Set());
    setTareasOmitidasMotivos({});
  };

  useLayoutEffect(() => {
    const topAntes = motivoTopAntesRef.current;
    if (topAntes === null) return;
    motivoTopAntesRef.current = null;
    const el = seccionMotivoRef.current;
    if (!el) return;
    const delta = el.getBoundingClientRect().top - topAntes;
    if (Math.abs(delta) < 1) return;
    const html = document.documentElement;
    const scrollPrevio = html.style.scrollBehavior;
    html.style.scrollBehavior = 'auto';
    window.scrollBy(0, delta);
    html.style.scrollBehavior = scrollPrevio;
  }, [form.motivoIngreso]);

  const seleccionarTipoAtencion = (modo) => {
    if (!vehiculoDetectado) return;
    setModoAtencion(modo);
    setTimeout(() => {
      datosVehiculoRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 250);
  };

  const seleccionarAreaTaller = (area) => {
    const next = new Set(areasSeleccionadas);
    if (next.has(area)) next.delete(area); else next.add(area);
    setAreasSeleccionadas(next);

    const validas = new Set(
      (next.size ? obtenerTareasReparacion().filter(t => next.has(t.area)) : []).map(t => t.id)
    );
    setTareasMarcadas(prev => {
      const limpio = new Set([...prev].filter(id => validas.has(id)));
      return limpio;
    });
  };

  const seleccionarServicioMantenimiento = (grupo) => {
    const apagando = servicioMantenimiento === grupo;
    setServicioMantenimiento(apagando ? '' : grupo);
    if (apagando) {
      setTareasMarcadas(new Set());
    } else {
      const todas = obtenerTareasMantenimiento(grupo);
      setTareasMarcadas(new Set(todas.map(t => t.id)));
    }
    setTareasOmitidasMotivos({});
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!form.placa.trim()) {
      addToast('La placa del vehículo es obligatoria', 'warning');
      return;
    }
    if (!vehiculoDetectado) {
      addToast('La unidad no está en la flota. Registre el vehículo.', 'error');
      return;
    }
    if (ordenActiva) {
      addToast(`La unidad ya tiene una orden abierta (${formatoOT(ordenActiva)}).`, 'error');
      return;
    }
    if (modoAtencion === 'taller') {
      if (!form.conductorEntrega.trim()) {
        addToast('El nombre del conductor es obligatorio', 'warning');
        return;
      }
      if (form.conductorEntrega.trim().length < 3) {
        addToast('Indique el nombre completo del conductor', 'warning');
        return;
      }
    }
    if (!form.mecanicoReceptor.trim()) {
      addToast('Seleccione el mecánico receptor', 'warning');
      return;
    }
    if (!form.motivoIngreso) {
      addToast('Seleccione el Motivo de Ingreso', 'warning');
      return;
    }
    if (form.motivoIngreso === 'falla' && areasSeleccionadas.size === 0) {
      addToast('Seleccione al menos un Área de Taller', 'warning');
      return;
    }
    const motivoSel = MOTIVOS_INGRESO.find(m => m.id === form.motivoIngreso);
    if (motivoSel?.requiereTexto && !form.diagnosticoInicial.trim()) {
      addToast('Describa el motivo en el campo de texto', 'warning');
      return;
    }
    if (form.tipoTrabajo === 'Mantenimiento' && !servicioMantenimiento) {
      addToast('Elija el servicio de mantenimiento (5,000 o 20,000 km)', 'warning');
      return;
    }
    if (tareasOmitidasFinales.some(t => !t.motivo)) {
      addToast('Indique el motivo de omisión de cada tarea', 'warning');
      return;
    }

    if (form.kilometraje !== '' && form.kilometraje !== null && form.kilometraje !== undefined) {
      const kmNum = Number(form.kilometraje);
      if (isNaN(kmNum) || kmNum < 0) {
        addToast('El kilometraje debe ser un número mayor o igual a 0', 'error');
        return;
      }
    }

    if (form.tiempoEstimadoHoras !== '' && form.tiempoEstimadoHoras !== null && form.tiempoEstimadoHoras !== undefined) {
      const horasNum = parseFloat(form.tiempoEstimadoHoras);
      if (isNaN(horasNum) || horasNum < 0 || horasNum > 1000) {
        addToast('El tiempo estimado debe estar entre 0 y 1,000 horas', 'error');
        return;
      }
    }

    if (modoAtencion === 'taller') {
      const faltantes = LADOS_VEHICULO.filter((lado) => !fotosLados[lado]);
      if (faltantes.length > 0) {
        const nombres = {
          frontal: 'Frontal',
          lateralIzquierdo: 'Lateral Izquierdo',
          lateralDerecho: 'Lateral Derecho',
          trasera: 'Trasera'
        };
        addToast(
          `Falta${faltantes.length > 1 ? 'n' : ''} la${faltantes.length > 1 ? 's' : ''} foto${faltantes.length > 1 ? 's' : ''}: ` +
          `${faltantes.map((lado) => nombres[lado]).join(', ')}. ` +
          'El ingreso requiere las 4 fotos de la unidad.',
          'warning',
          9000
        );
        return;
      }
    }

    // Bloqueo síncrono de doble envío. El botón sólo se deshabilita
    // con `loading` (después de varios await), así que un segundo clic
    // durante la revalidación/confirmación debe cortarse aquí mismo.
    if (enviandoRef.current) return;
    enviandoRef.current = true;

    try {
      const previasFrescas = await buscarPorPlaca(form.placa);
      const abiertaFresca = previasFrescas?.find(o => ESTADOS_EN_TALLER.includes(o.estado));
      if (abiertaFresca) {
        setOrdenActiva(abiertaFresca);
        addToast(`La unidad ya tiene una orden abierta (${formatoOT(abiertaFresca)}).`, 'error');
        enviandoRef.current = false;
        return;
      }
    } catch (err) {
      console.warn('No se pudo revalidar órdenes abiertas:', err);
      // Esta revalidación es la única barrera contra dos OT abiertas de la
      // misma placa: si falla (red/permisos) no se continúa a ciegas, porque
      // la creación podría encolarse offline y quedar duplicada.
      addToast('No se pudo verificar si la unidad ya tiene una orden abierta. Revise su conexión e inténtelo de nuevo.', 'error');
      enviandoRef.current = false;
      return;
    }

    const placaPreview = normalizarPlaca(form.placa) || 'sin placa';
    const confirmadoOrden = await confirm({
      title: modoAtencion === 'asistencia' ? '¿Registrar asistencia?' : '¿Crear orden de trabajo?',
      message: `Se registrará la unidad "${placaPreview}"${form.marca ? ` (${form.marca}${form.modelo ? ` ${form.modelo}` : ''})` : ''} y quedará visible para el taller.`,
      confirmText: 'Sí, crear orden',
      cancelText: 'Cancelar',
      danger: false
    });
    if (!confirmadoOrden) {
      enviandoRef.current = false;
      return;
    }

    setLoading(true);
    try {
      const placaLimpia = normalizarPlaca(form.placa);
      const cambiosLados = {};
      for (const lado of LADOS_VEHICULO) {
        const valor = fotosLadosNuevas[lado];
        // Un valor vacío ('') significa "quité la foto"; no se envía nada para que
        // guardarFotosBase no borre fotos existentes de la flota.
        if (valor) cambiosLados[lado] = valor;
      }
      if (placaLimpia && Object.keys(cambiosLados).length > 0) {
        const { errores, guardadoEnNube, motivoNube } = await guardarFotosBase(
          placaLimpia,
          cambiosLados,
          currentUser?.nombre || ''
        );
        if (errores.length > 0) {
          addToast(
            `No se subieron: ${errores.join(', ')}. Se conservaron las fotos anteriores.`,
            'warning',
            7000
          );
        } else if (guardadoEnNube === false) {
          addToast(
            `Las fotos se guardaron sólo en este dispositivo (${motivoNube || 'no se pudo guardar en la nube'}): no quedarán visibles para los demás.`,
            'warning',
            8000
          );
        } else {
          addToast('Fotos de la unidad actualizadas.', 'success');
        }
      }

      await crearOrden({
        ...form,
        placa: placaLimpia,
        areaPrincipal: areaPrincipalTexto || areaPorDefecto,
        kilometraje: form.kilometraje ? Number(form.kilometraje) : null,
        costoRepuestos: 0,
        costoManoObra: 0,
        costoTotal: 0,
        tipoAtencion: modoAtencion,
        creadoPor: currentUser?.nombre || 'Sistema',
        tiempoEstimadoHoras: parseFloat(form.tiempoEstimadoHoras) || 0,
        ...(tareasFinales.length > 0
          ? { actividades: construirActividades(tareasFinales, form.mecanicoAsignado, areaDefecto) }
          : {}),
        ...(tareasOmitidasFinales.length > 0 ? { tareasOmitidas: tareasOmitidasFinales } : {})
      });

      addToast(
        modoAtencion === 'asistencia'
          ? `Asistencia registrada y autoasignada a ${form.mecanicoAsignado || currentUser?.nombre}`
          : 'Orden de trabajo creada exitosamente',
        'success'
      );
      navigate('/ordenes');
    } catch (error) {
      console.error(error);
      addToast('Error al crear la orden: ' + error.message, 'error');
    } finally {
      enviandoRef.current = false;
      setLoading(false);
    }
  };

  const placaNoEnFlota = form.placa.trim().length >= 4 && !vehiculoDetectado;
  const camposBloqueados = !vehiculoDetectado;

  const fotosCompletas = LADOS_VEHICULO.filter((lado) => fotosLados[lado]).length;

  const kmAnterior = historialPrevio?.[0]?.kilometraje;
  const kmAnteriorTexto = kmAnterior ? `${formatearMiles(kmAnterior)} km` : 'Sin registro';

  const caracteristicasVehiculo = [
    ['Marca', form.marca],
    ['Modelo', form.modelo],
    ['Año', form.anio],
    ['N° de Motor', form.numMotor],
    ['VIN', form.vin],
    ['Departamento', form.departamento],
    ['Ruta asignada', form.ruta],
    ['Kilometraje anterior', kmAnteriorTexto]
  ];

  return (
    <div className="animate-fade-in pagina-nueva-orden">
      <div className="page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 16 }}>
        <div>
          <BotonVolver a="/ordenes" etiqueta="Volver a Órdenes" />
          <h1>Nueva Orden de Trabajo</h1>
          <p>Recepción e ingreso de vehiculos.</p>
        </div>

        <button
          type="button"
          className="btn btn-primary btn-lg"
          onClick={() => setIsScannerOpen(true)}
          style={{ gap: 8, boxShadow: 'var(--shadow-glow)' }}
        >
          <IconoMascara src="/iconos/camara-fotografica.png" size={20} /> Obtener Placa
        </button>
      </div>

      <ScannerModal
        isOpen={isScannerOpen}
        onClose={() => setIsScannerOpen(false)}
        onScanSuccess={handleScanSuccess}
      />

      <CameraModal
        isOpen={Boolean(camaraLado)}
        onClose={() => setCamaraLado('')}
        onFoto={archivo => guardarFotoLado(camaraLado, archivo)}
      />

      <form onSubmit={handleSubmit}>
        <div className="card" ref={tipoAtencionRef} style={{ marginBottom: 24, scrollMarginTop: 84 }}>
          <div className="form-section-title" style={{ marginTop: 0 }}>
            <IconoMascara className="icon" src="/iconos/consultas-taller.png" size={16} /> Tipo de Atención *
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(260px, 100%), 1fr))', gap: 12 }}>
            <button
              type="button"
              className="option-card"
              disabled={camposBloqueados}
              onClick={() => seleccionarTipoAtencion('taller')}
              style={{
                textAlign: 'left',
                padding: '16px 18px',
                borderRadius: 'var(--radius-md)',
                cursor: camposBloqueados ? 'not-allowed' : 'pointer',
                border: `1.5px solid ${modoAtencion === 'taller' && !camposBloqueados ? 'var(--color-accent)' : 'var(--color-border)'}`,
                background: modoAtencion === 'taller' && !camposBloqueados ? 'rgba(134,153,46,0.10)' : 'var(--color-bg-card)',
                color: 'var(--color-text-primary)',
                display: 'flex',
                gap: 12,
                alignItems: 'flex-start',
                opacity: camposBloqueados ? 0.45 : 1,
                transition: 'opacity 0.25s ease'
              }}
            >
              <IconoMascara src="/iconos/llave-inglesa.png" size={22} estilo={{ color: 'var(--color-accent)', marginTop: 2 }} />
              <span>
                <strong style={{ display: 'block', fontSize: 15, marginBottom: 3 }}>Ingreso a Taller</strong>
                <span style={{ fontSize: 12, color: 'var(--color-text-secondary)', lineHeight: 1.5 }}>
                  La unidad queda en el taller para reparación.
                </span>
              </span>
            </button>

            <button
              type="button"
              className="option-card"
              disabled={camposBloqueados}
              onClick={() => seleccionarTipoAtencion('asistencia')}
              style={{
                textAlign: 'left',
                padding: '16px 18px',
                borderRadius: 'var(--radius-md)',
                cursor: camposBloqueados ? 'not-allowed' : 'pointer',
                border: `1.5px solid ${modoAtencion === 'asistencia' && !camposBloqueados ? '#f59e0b' : 'var(--color-border)'}`,
                background: modoAtencion === 'asistencia' && !camposBloqueados ? 'rgba(245, 158, 11, 0.10)' : 'var(--color-bg-card)',
                color: 'var(--color-text-primary)',
                display: 'flex',
                gap: 12,
                alignItems: 'flex-start',
                opacity: camposBloqueados ? 0.45 : 1,
                transition: 'opacity 0.25s ease'
              }}
            >
              <IconoMascara src="/iconos/ubicacion-taller.png" size={22} estilo={{ color: '#f59e0b', marginTop: 2 }} />
              <span>
                <strong style={{ display: 'block', fontSize: 15, marginBottom: 3 }}>Asistencia en Sitio</strong>
                <span style={{ fontSize: 12, color: 'var(--color-text-secondary)', lineHeight: 1.5 }}>
                  Atención en el lugar, sin ingreso al taller.
                </span>
              </span>
            </button>
          </div>

          {camposBloqueados && (
            <p style={{ marginTop: 12, fontSize: 12.5, color: 'var(--color-text-muted)' }}>
              Bloqueado hasta registrar placa válida.
            </p>
          )}

          {modoAtencion === 'asistencia' && !camposBloqueados && currentUser?.nombre && (
            <div className="form-bloque" style={{
              marginTop: 14,
              padding: '10px 14px',
              background: 'rgba(245, 158, 11, 0.12)',
              border: '1px solid rgba(245, 158, 11, 0.35)',
              color: '#f59e0b',
              borderRadius: 'var(--radius-md)',
              fontSize: 13,
              display: 'flex',
              alignItems: 'center',
              gap: 8
            }}>
              <TbCircleCheck style={{ fontSize: 16, flexShrink: 0 }} />
              <span>
                {esMecanico
                  ? <>Autoasignada a <strong>{currentUser.nombre}</strong>.</>
                  : <>Elija el <strong>técnico</strong> y el <strong>encargado</strong>.</>}
              </span>
            </div>
          )}
        </div>

        <div
          className="card"
          ref={datosVehiculoRef}
          style={{ marginBottom: 24, scrollMarginTop: 84 }}
        >
          <div className="form-section-title" style={{ marginTop: 0 }}>
            <IconoMascara className="icon" src="/iconos/taller-reparacion.png" size={16} /> Datos del Vehículo
          </div>

          {ordenActiva && (
            <div role="alert" style={{
              background: 'rgba(239,68,68,0.10)',
              border: '1px solid rgba(239,68,68,0.4)',
              color: '#ef4444',
              padding: '12px 16px',
              borderRadius: 'var(--radius-md)',
              marginBottom: 16,
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              fontSize: 13
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700 }}>
                <TbAlertTriangle style={{ fontSize: 16, flexShrink: 0 }} />
                <span>Vehículo ya ingresado al taller: no puede darse de alta de nuevo</span>
              </div>
              <div style={{ color: 'var(--color-text-secondary)', fontSize: 12, fontWeight: 400 }}>
                La unidad mantiene la orden <strong>{formatoOT(ordenActiva)}</strong> en
                estado <strong>{etiquetaEstadoOrden(ordenActiva.estado)}</strong>. Entregue o cierre esa
                orden antes de registrar un nuevo ingreso.
              </div>
            </div>
          )}

          {historialPrevio && historialPrevio.length > 0 && (
            <div className="form-bloque" style={{
              background: 'rgba(134,153,46,0.10)',
              border: '1px solid rgba(134,153,46,0.3)',
              color: 'var(--color-text)',
              padding: '12px 16px',
              borderRadius: 'var(--radius-md)',
              marginBottom: 16,
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              fontSize: 13
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#60a5fa', fontWeight: 600 }}>
                <TbClipboardList style={{ fontSize: 16 }} />
                <span>Expediente histórico encontrado: {historialPrevio.length} {historialPrevio.length === 1 ? 'visita previa' : 'visitas previas'}</span>
              </div>
              <div style={{ color: 'var(--color-text-muted)', fontSize: 12 }}>
                Último ingreso: <strong>{historialPrevio[0].fechaIngreso?.toDate ? historialPrevio[0].fechaIngreso.toDate().toLocaleDateString('es-SV') : 'Reciente'}</strong> &bull; Km anterior: <strong>{historialPrevio[0].kilometraje ? `${formatearMiles(historialPrevio[0].kilometraje)} km` : 'No registrado'}</strong> &bull; Falla previa: <em>{historialPrevio[0].diagnosticoInicial || 'Mantenimiento preventivo'}</em>
              </div>
            </div>
          )}

          <div className="form-grid">
            <div className="form-group">
              <label className="form-label">Placa o Código QR *</label>
              <div style={{
                minHeight: 44,
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '0 12px',
                background: 'var(--color-bg-input)',
                border: '1px solid var(--color-border)',
                borderRadius: 'var(--radius-sm)',
                fontFamily: 'var(--font-mono)',
                fontSize: 15,
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: 1,
                color: form.placa ? 'var(--color-text-primary)' : 'var(--color-text-muted)'
              }}>
                <IconoMascara src="/iconos/camara-fotografica.png" size={17} estilo={{ color: 'var(--color-accent)', flexShrink: 0 }} />
                {form.placa || 'Sin placa'}
              </div>
              <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                Carga automática al <strong style={{ color: 'var(--color-accent)' }}>Obtener Placa</strong>
              </span>
            </div>

            <div className="form-group">
              <label className="form-label">Nuevo Kilometraje (Km)</label>
              <input
                type="text"
                name="kilometraje"
                value={formatoKmEntrada(form.kilometraje)}
                onChange={handleChange}
                placeholder="Kilometraje actual del odómetro"
                className="form-input"
                inputMode="numeric"
                autoComplete="off"
                enterKeyHint="next"
                disabled={camposBloqueados}
              />
              <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                {camposBloqueados ? 'Bloqueado hasta registrar placa válida.' : 'Editable.'}
              </span>
            </div>

            {placaNoEnFlota && (
              <div className="form-group full-width form-bloque">
                <div style={{
                  background: 'rgba(239, 68, 68, 0.12)',
                  border: '1.5px solid rgba(239, 68, 68, 0.45)',
                  color: '#ef4444',
                  padding: '14px 18px',
                  borderRadius: 'var(--radius-md)',
                  fontSize: 13,
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 12,
                  boxShadow: '0 4px 12px rgba(239, 68, 68, 0.08)'
                }}>
                  <TbLock style={{ fontSize: 22, flexShrink: 0, marginTop: 2 }} />
                  <div style={{ flex: 1, textTransform: 'none' }}>
                    <div style={{ fontWeight: 800, fontSize: 14, marginBottom: 2 }}>
                      La unidad no está registrada en la flota.
                    </div>
                    <div style={{ color: 'var(--color-text-secondary)', lineHeight: 1.4 }}>
                      Los demás campos del formulario permanecen bloqueados. Registre primero el vehículo en el módulo de flota para poder habilitar el ingreso a taller.
                    </div>
                    {esAdmin && (
                      <div style={{ marginTop: 10 }}>
                        <Link to="/admin/vehiculos" className="btn btn-sm btn-secondary" style={{ color: '#ef4444', borderColor: '#ef4444' }}>
                          Ir al Registro de Vehículos
                        </Link>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {!form.placa.trim() && (
              <div className="form-group full-width">
                <span style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>

                </span>
              </div>
            )}
          </div>

          {vehiculoDetectado && (
            <div className="form-bloque" style={{
              marginTop: 4,
              border: '1px solid var(--color-border)',
              borderRadius: 'var(--radius-md)',
              background: 'var(--color-bg-input)',
              padding: '11px 14px 13px'
            }}>
              <div style={{
                display: 'flex',
                alignItems: 'center',
                gap: 7,
                fontSize: 10.5,
                fontWeight: 800,
                textTransform: 'uppercase',
                letterSpacing: 0.7,
                color: 'var(--color-accent)',
                marginBottom: 10
              }}>
                <TbCircleCheck style={{ fontSize: 14 }} />
                Información almacenada en el sistema — {form.placa}
              </div>
              <div style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(min(150px, 100%), 1fr))',
                gap: '8px 16px'
              }}>
                {caracteristicasVehiculo.map(([etiqueta, valor]) => (
                  <div key={etiqueta} style={{ minWidth: 0 }}>
                    <div style={{
                      fontSize: 9.5,
                      fontWeight: 700,
                      textTransform: 'uppercase',
                      letterSpacing: 0.5,
                      color: 'var(--color-text-muted)'
                    }}>
                      {etiqueta}
                    </div>
                    <div style={{
                      fontSize: 12.5,
                      fontWeight: 600,
                      color: etiqueta === 'Kilometraje anterior' ? 'var(--color-accent)' : 'var(--color-text-primary)',
                      fontFamily: ['VIN', 'N° de Motor'].includes(etiqueta) ? 'var(--font-mono)' : 'inherit',
                      wordBreak: 'break-word'
                    }}>
                      {valor || '—'}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <fieldset
            disabled={camposBloqueados}
            style={{
              border: 'none',
              padding: 0,
              margin: 0,
              opacity: camposBloqueados ? 0.45 : 1,
              pointerEvents: camposBloqueados ? 'none' : 'auto',
              transition: 'opacity 0.25s ease'
            }}
          >
            <div className="form-section-title" ref={seccionRecepcionRef}>
              <IconoMascara className="icon" src="/iconos/personal-taller.png" size={16} /> Datos de Recepción, Encargado y Personal
            </div>
            <div className="form-grid">
              <div className="form-group">
                <label className="form-label">
                  Conductor que Entrega {modoAtencion === 'asistencia' ? '(opcional en asistencia en sitio)' : '*'}
                </label>
                <input
                  type="text"
                  name="conductorEntrega"
                  value={form.conductorEntrega}
                  onChange={handleChange}
                  className="form-input name-field"
                  placeholder="Nombre completo del conductor..."
                  list="lista-conductores-orden"
                  required={modoAtencion === 'taller'}
                />
                <datalist id="lista-conductores-orden">
                  {conductores.map(c => <option key={c} value={c} />)}
                </datalist>
              </div>
              <div className="form-group">
                <label className="form-label">
                  Usuario Receptor *{esMecanico && (
                    <TbLock style={{ marginLeft: 5, verticalAlign: -1, color: 'var(--color-text-muted)' }} title="Bloqueado por sesión" />
                  )}
                </label>
                <select
                  name="mecanicoReceptor"
                  value={form.mecanicoReceptor}
                  onChange={handleChange}
                  className="form-select"
                  required={modoAtencion === 'taller'}
                  disabled={camposBloqueados || esMecanico}
                  style={{ fontSize: 13, opacity: (camposBloqueados || esMecanico) ? 0.75 : 1, cursor: (camposBloqueados || esMecanico) ? 'not-allowed' : 'pointer' }}
                >
                  <option value="">— Seleccione el receptor —</option>
                  {opcionesReceptor.map(m => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
                <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                  {esMecanico
                    ? <><TbLock style={{ marginRight: 4, verticalAlign: -1 }} />Bloqueado: {currentUser.nombre} recibe la unidad.</>
                    : modoAtencion === 'asistencia'
                      ? 'Técnico que acudirá al sitio.'
                      : form.mecanicoReceptor && currentUser?.nombre && form.mecanicoReceptor === currentUser.nombre
                        ? `Automático: ${currentUser.nombre}.`
                        : 'Técnico que recibe la unidad.'}
                </span>
              </div>

              <div className="form-group">
                <label className="form-label">
                  Encargado de trabajar en la Unidad
                  {(esMecanico && modoAtencion === 'asistencia') && (
                    <TbLock style={{ marginLeft: 5, verticalAlign: -1, color: 'var(--color-text-muted)' }} title="Bloqueado por sesión" />
                  )}
                </label>
                <select
                  name="mecanicoAsignado"
                  value={form.mecanicoAsignado || ''}
                  onChange={handleChange}
                  className="form-select"
                  disabled={camposBloqueados || (esMecanico && modoAtencion === 'asistencia')}
                  style={{ fontSize: 13, opacity: (camposBloqueados || (esMecanico && modoAtencion === 'asistencia')) ? 0.75 : 1, cursor: (camposBloqueados || (esMecanico && modoAtencion === 'asistencia')) ? 'not-allowed' : 'pointer' }}
                >
                  <option value="">— Sin asignación —</option>
                  {opcionesEncargado.map(m => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
                <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                  {esMecanico && modoAtencion === 'asistencia'
                    ? <>Bloqueado: tú introduces la unidad.</>
                    : modoAtencion === 'asistencia'
                      ? 'Opcional: cualquier mecánico.'
                      : 'Opcional: asígnelo a un compañero o déjelo sin asignar.'}
                </span>
              </div>

              <div className="form-group">
                <label className="form-label">Tiempo Estimado de Solución (horas)</label>
                <input
                  type="text"
                  name="tiempoEstimadoHoras"
                  value={form.tiempoEstimadoHoras}
                  onChange={handleChange}
                  placeholder="Horas estimadas de trabajo"
                  className="form-input"
                  inputMode="decimal"
                  enterKeyHint="done"
                />
                <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                  Tiempo estimado para cálculo de tiempo por actividad
                </span>
              </div>

              <div className="form-group">
                <label className="form-label">Fecha y Hora de Ingreso (Automática)</label>
                <input
                  type="text"
                  value={fechaIngresoTexto}
                  className="form-input"
                  disabled
                  style={{ opacity: 0.7 }}
                />
              </div>
            </div>

            <div className="form-section-title" ref={seccionMotivoRef}>
              <IconoMascara className="icon" src="/iconos/registro.png" size={16} /> Motivo de Ingreso *
            </div>
            <p style={{ fontSize: 12.5, color: 'var(--color-text-muted)', marginBottom: 10 }}>
              Seleccione el tipo de servicio requerido para la unidad.
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))', gap: 10, marginBottom: 12 }}>
              {MOTIVOS_INGRESO.map(m => {
                const activo = form.motivoIngreso === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    className="option-card"
                    onClick={() => seleccionarMotivo(m)}
                    style={{
                      textAlign: 'left',
                      padding: '14px 16px',
                      borderRadius: 'var(--radius-md)',
                      cursor: 'pointer',
                      border: `1.5px solid ${activo ? 'var(--color-accent)' : 'var(--color-border)'}`,
                      background: activo ? 'var(--color-accent-light)' : 'var(--color-bg-card)',
                      color: 'var(--color-text-primary)',
                      display: 'flex',
                      gap: 10,
                      alignItems: 'center',
                      minHeight: 52
                    }}
                  >
                    <span style={{
                      width: 18,
                      height: 18,
                      borderRadius: '50%',
                      border: `2px solid ${activo ? 'var(--color-accent)' : 'var(--color-text-muted)'}`,
                      background: activo ? 'var(--color-accent)' : 'transparent',
                      flexShrink: 0,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}>
                      {activo && <TbCircleCheck size={11} color="#fff" />}
                    </span>
                    <strong style={{ fontSize: 14.5 }}>{m.label}</strong>
                  </button>
                );
              })}
            </div>

            {MOTIVOS_INGRESO.find(m => m.id === form.motivoIngreso)?.requiereTexto && (
              <div className="form-group full-width form-bloque" style={{ marginBottom: 14 }}>
                <label className="form-label">Describa el motivo / problema *</label>
                <textarea
                  name="diagnosticoInicial"
                  value={form.diagnosticoInicial}
                  onChange={handleChange}
                  placeholder="Describa el motivo del ingreso..."
                  className="form-textarea"
                  rows={3}
                />
              </div>
            )}

            {form.motivoIngreso === 'falla' && (
              <div className="form-bloque">
                <div className="form-section-title">
                  <IconoMascara className="icon" src="/iconos/taller.png" size={16} /> Áreas de Taller *
                </div>
                <p style={{ fontSize: 12.5, color: 'var(--color-text-muted)', marginBottom: 10 }}>
                  Seleccione las especialidades asignadas a la reparación.
                </p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 4 }}>
                  {AREAS_SELECT.map(area => {
                    const activo = areasSeleccionadas.has(area);
                    return (
                      <button
                        key={area}
                        type="button"
                        onClick={() => seleccionarAreaTaller(area)}
                        style={{
                          padding: '10px 14px',
                          fontSize: 13.5,
                          borderRadius: 'var(--radius-sm)',
                          cursor: 'pointer',
                          border: `1.5px solid ${activo ? 'var(--color-accent)' : 'var(--color-border)'}`,
                          background: activo ? 'var(--color-accent-light)' : 'var(--color-bg-card)',
                          color: activo ? 'var(--color-accent)' : 'var(--color-text-primary)',
                          fontWeight: activo ? 700 : 500,
                          minHeight: 44,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6
                        }}
                      >
                        {activo && <TbCheck size={14} style={{ flexShrink: 0 }} />}
                        {area}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="form-section-title" ref={seccionTareasRef}>
              <IconoMascara className="icon" src="/iconos/llave-inglesa.png" size={16} /> Tareas a Realizar
            </div>
            <p style={{ fontSize: 12.5, color: 'var(--color-text-muted)', marginBottom: 10 }}>
              {modoMantenimiento ? (
                <>Protocolo de servicio pre-cargado. Si omite alguna tarea, justifique el motivo.</>
              ) : (
                <>Seleccione las tareas que se incorporarán a la orden de trabajo.</>
              )}
            </p>

            {modoMantenimiento && (
              <div className="form-bloque" style={{ marginBottom: 14 }}>
                <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--color-text-secondary)', marginBottom: 8 }}>
                  1. Elija el servicio de mantenimiento:
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))', gap: 10 }}>
                  {GRUPOS_MANTENIMIENTO.map(g => {
                    const activo = servicioMantenimiento === g.id;
                    return (
                      <button
                        key={g.id}
                        type="button"
                        className="option-card"
                        onClick={() => seleccionarServicioMantenimiento(g.id)}
                        style={{
                          textAlign: 'left',
                          padding: '14px 16px',
                          borderRadius: 'var(--radius-md)',
                          cursor: 'pointer',
                          border: `1.5px solid ${activo ? 'var(--color-accent)' : 'var(--color-border)'}`,
                          background: activo ? 'var(--color-accent-light)' : 'var(--color-bg-card)',
                          color: 'var(--color-text-primary)',
                          display: 'flex',
                          gap: 12,
                          alignItems: 'flex-start'
                        }}
                      >
                        <TbCircleCheck style={{ fontSize: 22, color: activo ? 'var(--color-accent)' : 'var(--color-text-muted)', marginTop: 2, flexShrink: 0 }} />
                        <span>
                          <strong style={{ display: 'block', fontSize: 15, marginBottom: 3 }}>{g.nombre}</strong>
                          <span style={{ fontSize: 12, color: 'var(--color-text-secondary)', lineHeight: 1.5 }}>{g.resumen}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {form.motivoIngreso === 'falla' && areasSeleccionadas.size === 0 && (
              <p className="form-bloque" style={{ fontSize: 12.5, color: 'var(--color-text-muted)', padding: '10px 12px', background: 'var(--color-bg-input)', border: '1px dashed var(--color-border)', borderRadius: 'var(--radius-md)', margin: 0, marginBottom: 12 }}>
                Seleccione al menos un área de taller para desplegar las tareas sugeridas.
              </p>
            )}

            {tareasCatalogo.length > 0 && (
              <div className="task-checklist form-bloque">
                <div className="task-checklist-header">
                  <span>{tareasMarcadas.size} de {tareasCatalogo.length} seleccionadas</span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button type="button" className="btn btn-sm btn-secondary" onClick={() => marcarTodas(true)}>Todas</button>
                    {!modoMantenimiento && (
                      <button type="button" className="btn btn-sm btn-secondary" onClick={() => marcarTodas(false)}>Ninguna</button>
                    )}
                  </div>
                </div>
                {tareasCatalogo.map(t => {
                  const marcada = tareasMarcadas.has(t.id);
                  const omitidaEnMantenimiento = modoMantenimiento && !marcada;
                  return (
                    <div key={t.id}>
                      <label className={`task-check-item ${marcada ? 'is-checked' : ''}`}>
                        <input
                          type="checkbox"
                          checked={marcada}
                          onChange={() => alternarTarea(t.id)}
                        />
                        <span className="task-check-desc">{t.descripcion}</span>
                        <span className="task-check-meta">
                          <span className="task-check-area">{t.area}</span>
                          <span className="task-check-time">{t.tiempoEstimadoMinutos} min</span>
                        </span>
                      </label>
                      {omitidaEnMantenimiento && (
                        <div className="task-omission">
                          <label className="task-omission-label">Motivo por el que se omite *</label>
                          <input
                            type="text"
                            className="form-input"
                            value={tareasOmitidasMotivos[t.id] || ''}
                            onChange={(e) => marcarMotivoOmitida(t.id, e.target.value)}
                            placeholder="Motivo u observación de omisión..."
                            enterKeyHint="done"
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {modoMantenimiento && !servicioMantenimiento && (
              <p className="form-bloque" style={{ fontSize: 12.5, color: 'var(--color-text-muted)', padding: '10px 12px', background: 'var(--color-bg-input)', border: '1px dashed var(--color-border)', borderRadius: 'var(--radius-md)', margin: 0 }}>
                Seleccione la pauta de kilometraje para cargar las actividades correspondientes.
              </p>
            )}

            {tareasOmitidasFinales.length > 0 && (
              <div className="form-bloque" style={{ marginTop: 16 }}>
                <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--color-text-secondary)', marginBottom: 8 }}>
                  Tareas omitidas ({tareasOmitidasFinales.length}):
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {tareasOmitidasFinales.map(a => (
                    <div
                      key={a.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        padding: '8px 10px',
                        background: 'var(--color-bg-input)',
                        border: '1px dashed var(--color-border)',
                        borderRadius: 'var(--radius-sm)',
                        fontSize: 13
                      }}
                    >
                      <span style={{ flex: 1, color: 'var(--color-text-secondary)' }}>{a.descripcion}</span>
                      <span style={{ fontSize: 11, color: 'var(--color-text-muted)', fontStyle: 'italic', flexShrink: 0 }}>
                        {a.motivo || '—'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="form-bloque" style={{ marginTop: 16 }}>
              <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--color-text-secondary)', marginBottom: 8 }}>
                ¿Falta una actividad? Agréguela directamente (opcional):
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <input
                  type="text"
                  className="form-input"
                  style={{ flex: '1 1 220px', minWidth: 0 }}
                  value={nuevaActividad}
                  onChange={(e) => setNuevaActividad(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); agregarActividadManual(); } }}
                  placeholder="Descripción de la actividad..."
                  enterKeyHint="done"
                />
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={agregarActividadManual}
                  title="Agregar esta actividad a la OT"
                  style={{ minHeight: 42, padding: '8px 16px', flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 6 }}
                >
                  <TbPlus /> Agregar
                </button>
              </div>
              {tareasManuales.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 }}>
                  {tareasManuales.map((a) => (
                    <div
                      key={a.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                        padding: '8px 12px',
                        background: 'var(--color-bg-input)',
                        border: '1px solid var(--color-border)',
                        borderRadius: 'var(--radius-sm)',
                        fontSize: 13
                      }}
                    >
                      <span style={{ flex: 1, minWidth: 0, wordBreak: 'break-word', fontWeight: 600 }}>
                        {a.descripcion}
                      </span>
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        onClick={() => quitarActividadManual(a.id)}
                        title="Quitar actividad"
                        aria-label="Quitar actividad"
                        style={{ flexShrink: 0, padding: '6px 10px', color: '#ef4444' }}
                      >
                        <TbTrash size={15} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="form-section-title" ref={seccionFotosRef}>
              <IconoMascara className="icon" src="/iconos/camara-fotografica.png" size={16} /> Inspección Perimetral 360° (Estado Actual de la Unidad)
              <span
                className={`badge ${fotosCompletas === LADOS_VEHICULO.length ? 'badge-finalizado' : 'badge-pausado'}`}
                style={{ marginLeft: 8, fontSize: 10.5, padding: '2px 8px' }}
              >
                {fotosCompletas}/{LADOS_VEHICULO.length} fotos
              </span>
            </div>
            <p style={{ fontSize: 12.5, color: 'var(--color-text-muted)', marginBottom: 14 }}>
              Registro fotográfico perimetral del vehículo. Las 4 tomas son obligatorias para el ingreso formal a taller.
            </p>

            <div className="side-photos-grid">
              {FOTOS_PERIMETRAL.map(({ key, num, label, tag, titulo, hint, alt }) => {
                const foto = fotosLados[key];
                const menuAbierto = menuFotoLado === key;
                const ocupado = ladoProcesando === key;
                return (
                  <div key={key} className="side-photo-card">
                    <div className="side-photo-header">
                      <span className="side-photo-label"><IconoMascara src="/iconos/camara-fotografica.png" size={12} /> {num}. {label}</span>
                      <span className="side-photo-angle-tag">{tag}</span>
                    </div>

                    {foto ? (
                      <div className="side-photo-preview">
                        <Foto
                          src={foto}
                          alt={alt}
                          onAmpliar={() => setVisor({ src: foto, titulo: `${label} — ${form.placa || 'unidad en registro'}` })}
                        />
                        <span className="badge-captured"><TbCircleCheck /> Lista</span>
                      </div>
                    ) : (
                      <div className="side-photo-upload">
                        <div className="upload-icon-circle">
                          <IconoMascara src="/iconos/camara-fotografica.png" size={20} />
                        </div>
                        <span className="side-photo-upload-text">{titulo}</span>
                        <span className="side-photo-upload-hint">{hint}</span>
                      </div>
                    )}

                    <div className="side-photo-actions">
                      <button
                        type="button"
                        className={`btn btn-sm side-photo-option ${menuAbierto ? 'btn-secondary' : 'btn-primary'}`}
                        style={{ gridColumn: '1 / -1' }}
                        onClick={() => setMenuFotoLado(menuAbierto ? '' : key)}
                        aria-expanded={menuAbierto}
                        disabled={ocupado}
                      >
                        <IconoMascara src="/iconos/camara-fotografica.png" size={12} /> {ocupado ? textoProceso : 'Agregar o actualizar foto'}
                      </button>

                      {foto && (
                        <button
                          type="button"
                          className="btn btn-danger btn-sm side-photo-option"
                          style={{ gridColumn: '1 / -1' }}
                          onClick={() => { handleQuitarFotoLado(key); setMenuFotoLado(''); }}
                          title={`Quitar la foto ${label}`}
                        >
                          <TbTrash size={12} /> Quitar
                        </button>
                      )}

                      {menuAbierto && (
                        <>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm side-photo-option"
                            onClick={() => { setCamaraLado(key); setMenuFotoLado(''); }}
                          >
                            <IconoMascara src="/iconos/camara-fotografica.png" size={12} /> Cámara
                          </button>
                          <label className="btn btn-secondary btn-sm side-photo-option">
                            <TbUpload /> Subir
                            <input
                              type="file"
                              accept="image/*"
                              style={{ display: 'none' }}
                              onChange={(e) => { handleFotoLadoChange(key, e); setMenuFotoLado(''); }}
                            />
                          </label>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </fieldset>
        </div>

        <div className="form-actions-bar" ref={botonGuardarRef}>
          <button
            type="button"
            className="btn btn-secondary btn-lg"
            onClick={async () => {
              if (hayDatosSinGuardar) {
                const ok = await confirm({
                  title: '¿Cancelar la orden?',
                  message: AVISO_DATOS_SIN_GUARDAR,
                  confirmText: 'Sí, salir',
                  cancelText: 'Seguir aquí',
                });
                if (!ok) return;
              }
              navigate(-1);
            }}
          >
            <TbX /> Cancelar
          </button>
          <button
            type="submit"
            className="btn btn-primary btn-lg"
            disabled={loading || camposBloqueados || Boolean(ordenActiva)}
            title={
              ordenActiva
                ? 'La unidad ya tiene una orden abierta'
                : camposBloqueados
                  ? 'Escriba o escanee una placa de la flota'
                  : ''
            }
          >
            {loading ? (
              <>
                <div className="spinner" style={{ width: 18, height: 18, borderWidth: 2 }} />
                {modoAtencion === 'asistencia' ? 'Guardando...' : 'Registrando...'}
              </>
            ) : (
              <>
                <TbDeviceFloppy /> {modoAtencion === 'asistencia' ? 'Guardar Asistencia' : 'Ingresar a Taller'}
              </>
            )}
          </button>
        </div>
      </form>

      <VisorFoto
        src={visor?.src}
        titulo={visor?.titulo}
        onCerrar={() => setVisor(null)}
      />
    </div>
  );
}
