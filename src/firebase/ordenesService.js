import { normalizarPlaca } from '../utils/placas';
import { filtrarVIN } from '../utils/formato';
import {
  collection,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  getDocs,
  getDoc,
  query,
  where,
  orderBy,
  onSnapshot,
  serverTimestamp,
  runTransaction
} from 'firebase/firestore';
import { db, isFirebaseConfigured } from './config';
import { cabenFotosDe, PRESUPUESTO_DOC_FOTOS } from './fotosConfig';
import {
  contarLectura, contarEscritura, aproximarBytes,
} from '../services/metricasService';
import { registrarBitacora, TIPOS_BITACORA } from '../services/bitacoraService';

const ORDERS_COLLECTION = 'ordenes_trabajo';
const LOCAL_STORAGE_KEY = 'pan_sinai_ordenes_data_v3';

export const TRANSICIONES_VALIDAS = {
  ingresado: ['pendiente_diagnostico', 'en_proceso', 'cancelado'],
  pendiente_diagnostico: ['en_proceso', 'esperando_repuestos', 'pendiente_autorizacion', 'cancelado'],
  en_proceso: ['esperando_repuestos', 'pendiente_autorizacion', 'pausado', 'finalizado'],
  esperando_repuestos: ['en_proceso', 'pausado', 'cancelado'],
  pendiente_autorizacion: ['en_proceso', 'esperando_repuestos', 'cancelado'],
  pausado: ['en_proceso', 'esperando_repuestos', 'pendiente_autorizacion'],
  finalizado: ['listo_entrega', 'en_proceso'],
  listo_entrega: ['entregado', 'en_proceso'],
  entregado: [],
  cancelado: []
};


function toMillis(marca) {
  if (!marca) return null;
  if (typeof marca.toMillis === 'function') return marca.toMillis();
  if (typeof marca.toDate === 'function') return marca.toDate().getTime();
  const ms = new Date(marca).getTime();
  return Number.isNaN(ms) ? null : ms;
}

export function minutosDesde(marca) {
  const ms = toMillis(marca);
  if (!ms) return 0;
  return Math.max(0, Math.round((Date.now() - ms) / 60000));
}

function marcaActual() {
  return new Date().toISOString();
}

function minutosRealesDeOrden(orden, minutosAlternativos = 0) {
  const base = Number(orden?.tiempoRealMinutos) || 0;
  const parcial = orden?.trabajoEnCurso ? minutosDesde(orden.tiempoInicioTrabajo) : 0;
  if (parcial > 0) return base + parcial;
  return Number(minutosAlternativos) || base;
}


function wrapLocalData(item) {
  let fechaIng = item.fechaIngreso;
  if (fechaIng && typeof fechaIng === 'string') {
    fechaIng = { toDate: () => new Date(item.fechaIngreso) };
  } else if (!fechaIng?.toDate) {
    fechaIng = { toDate: () => new Date() };
  }

  let fechaSal = item.fechaSalida;
  if (fechaSal && typeof fechaSal === 'string') {
    fechaSal = { toDate: () => new Date(item.fechaSalida) };
  }

  return {
    ...item,
    fechaIngreso: fechaIng,
    fechaSalida: fechaSal,
    actividades: Array.isArray(item.actividades) ? item.actividades : [],
    historialEstados: Array.isArray(item.historialEstados) ? item.historialEstados : []
  };
}

// Último espejo leído de localStorage. Cada listener (página + paleta de
// comandos) llamaba a getLocalOrders() en CADA evento, re-parseando toda la
// colección; ahora se reutiliza mientras el string no cambie, igual que el
// cache de repositorio.js.
let cacheLocal = { raw: null, ordenes: null };

function getLocalOrders() {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) {
      saveLocalOrders([], false);
      return [];
    }
    if (cacheLocal.raw === raw && cacheLocal.ordenes) {
      return cacheLocal.ordenes;
    }
    const parsed = JSON.parse(raw);
    const lista = parsed.map(wrapLocalData);
    if (asignarNumerosFaltantes(lista)) saveLocalOrders(lista, false);
    cacheLocal = { raw, ordenes: lista };
    return lista;
  } catch {
    return [];
  }
}

function saveLocalOrders(orders, dispatch = true) {
  try {
    const serialized = orders.map(o => ({
      ...o,
      fechaIngreso: o.fechaIngreso?.toDate ? o.fechaIngreso.toDate().toISOString() : o.fechaIngreso,
      fechaSalida: o.fechaSalida?.toDate ? o.fechaSalida.toDate().toISOString() : o.fechaSalida,
    }));
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(serialized));
    if (dispatch) window.dispatchEvent(new CustomEvent('pan_sinai_orders_updated'));
  } catch (e) {
    console.error('Error guardando en localStorage', e);
  }
}

export function formatoOT(orden) {
  const n = Number(orden?.numeroOrden);
  if (n > 0) return `OT-${String(n).padStart(4, '0')}`;
  return `OT-${String(orden?.id || '').slice(0, 6).toUpperCase()}`;
}

function asignarNumerosFaltantes(ordenes) {
  const sinNumero = ordenes
    .filter(o => !(Number(o.numeroOrden) > 0))
    .sort((a, b) => (toMillis(a.fechaIngreso) || 0) - (toMillis(b.fechaIngreso) || 0));
  if (sinNumero.length === 0) return false;
  const max = ordenes.reduce((m, o) => Math.max(m, Number(o.numeroOrden) || 0), 0);
  let n = max;
  for (const o of sinNumero) o.numeroOrden = ++n;
  return true;
}

async function siguienteNumeroOrden() {
  if (isFirebaseConfigured && db) {
    try {
      const ref = doc(db, 'contadores', ORDERS_COLLECTION);
      // Lectura + incremento en una transacción; con getDoc→setDoc
      // planos dos usuarios a la vez podían recibir el mismo número.
      const nuevo = await runTransaction(db, async (tx) => {
        const snap = await tx.get(ref);
        const actual = Number(snap.exists() ? snap.data().valor : 0) || 0;
        const valor = actual + 1;
        tx.set(ref, { valor });
        return valor;
      });
      contarLectura();
      contarEscritura();
      return nuevo;
    } catch (e) {
      console.warn('No se pudo leer el contador de órdenes:', e);
      return null;
    }
  }
  const ordenes = getLocalOrders();
  const max = ordenes.reduce((m, o) => Math.max(m, Number(o.numeroOrden) || 0), 0);
  return max + 1;
}


export async function crearOrden(datosOrden) {
  const numeroOrden = await siguienteNumeroOrden();

  const initialActividades = Array.isArray(datosOrden.actividades) && datosOrden.actividades.length > 0
    ? datosOrden.actividades
    : [
        {
          id: 'act-' + Date.now().toString(36) + '-1',
          descripcion: datosOrden.diagnosticoInicial || 'Revisión y mantenimiento general',
          area: datosOrden.areaPrincipal || 'General',
          mecanicoAsignado: datosOrden.mecanicoAsignado || '',
          estado: 'pendiente',
          tiempoEstimadoMinutos: (Number(datosOrden.tiempoEstimadoHoras) || 2) * 60,
          tiempoRealMinutos: 0,
          observaciones: ''
        }
      ];

  const initialHistory = [
    {
      estado: 'ingresado',
      fecha: new Date().toISOString(),
      usuario: datosOrden.mecanicoReceptor || 'Recepción',
      motivo: 'Ingreso inicial a taller'
    }
  ];

  if (isFirebaseConfigured && db) {
    const orden = {
      placa: normalizarPlaca(datosOrden.placa),
      marca: datosOrden.marca || '',
      modelo: datosOrden.modelo || '',
      numMotor: datosOrden.numMotor || '',
      vin: filtrarVIN(datosOrden.vin),
      anio: datosOrden.anio || '',
      kilometraje: Number(datosOrden.kilometraje) || 0,
      departamento: datosOrden.departamento || 'San Salvador',
      ruta: datosOrden.ruta || 'Ruta 01 - San Salvador Centro & Escalerón',
      fechaIngreso: serverTimestamp(),
      conductorEntrega: datosOrden.conductorEntrega || '',
      mecanicoReceptor: datosOrden.mecanicoReceptor || '',
      diagnosticoInicial: datosOrden.diagnosticoInicial || '',
      problemasEncontrados: datosOrden.problemasEncontrados || '',
      solucionAplicada: '',
      costoRepuestos: Number(datosOrden.costoRepuestos) || 0,
      costoManoObra: Number(datosOrden.costoManoObra) || 0,
      costoTotal: (Number(datosOrden.costoRepuestos) || 0) + (Number(datosOrden.costoManoObra) || 0),
      tipoTrabajo: datosOrden.tipoTrabajo || 'Correctivo',
      tipoAtencion: datosOrden.tipoAtencion || 'taller',
      numeroOrden: numeroOrden || null,
      areaPrincipal: datosOrden.areaPrincipal || 'General',
      mecanicoAsignado: datosOrden.mecanicoAsignado || '',
      tiempoEstimadoHoras: Number(datosOrden.tiempoEstimadoHoras) || 0,
      tiempoRealMinutos: 0,
      tiempoInicioTrabajo: null,
      tiempoFinTrabajo: null,
      trabajoEnCurso: false,
      estado: 'ingresado',
      fechaSalida: null,
      personaRetira: '',
      observacionesFinales: '',
      recomendaciones: '',
      actividades: initialActividades,
      historialEstados: initialHistory,
      fotosLados: datosOrden.fotosLados || { frontal: '', lateralIzquierdo: '', lateralDerecho: '', trasera: '' },
      fotosIngreso: datosOrden.fotosIngreso || [],
      fotosSalida: [],
      creadoPor: datosOrden.creadoPor || 'Sistema',
      actualizadoEn: serverTimestamp()
    };

    if (!cabenFotosDe(orden)) {
      orden.fotosLados = { frontal: '', lateralIzquierdo: '', lateralDerecho: '', trasera: '' };
      console.warn(
        'Orden con demasiadas fotos: se omitió la copia de fotosLados ' +
        `(presupuesto ${Math.round(PRESUPUESTO_DOC_FOTOS / 1024)} KB por documento).`
      );
    }
    if (!cabenFotosDe(orden)) {
      orden.fotosIngreso = [];
      console.warn('Orden con demasiadas fotos: se omitieron las fotos de ingreso.');
    }
    if (!cabenFotosDe(orden)) {
      while (!cabenFotosDe(orden) && orden.fotosSalida.length > 0) {
        orden.fotosSalida = orden.fotosSalida.slice(0, -1);
      }
      console.warn('Orden con demasiadas fotos: se recortaron las fotos de salida.');
    }

    const docRef = await addDoc(collection(db, ORDERS_COLLECTION), orden);
    contarEscritura(aproximarBytes(orden));
    registrarBitacora({
      tipo: TIPOS_BITACORA.ORDEN,
      accion: 'crear',
      detalle: `Abrió la orden de ${orden.placa} (${docRef.id})`,
      datos: { id: docRef.id, placa: orden.placa, cliente: orden.cliente || orden.conductor || '' },
    });
    return { id: docRef.id, ...orden };
  } else {
    const orders = getLocalOrders();
    const newId = 'ord-' + Date.now().toString(36);
    const cRep = Number(datosOrden.costoRepuestos) || 0;
    const cMo = Number(datosOrden.costoManoObra) || 0;

    const newOrder = {
      id: newId,
      ...datosOrden,
      ...(numeroOrden ? { numeroOrden } : {}),
      placa: normalizarPlaca(datosOrden.placa),
      kilometraje: Number(datosOrden.kilometraje) || 0,
      costoRepuestos: cRep,
      costoManoObra: cMo,
      costoTotal: cRep + cMo,
      tiempoEstimadoHoras: Number(datosOrden.tiempoEstimadoHoras) || 0,
      tiempoRealMinutos: 0,
      estado: 'ingresado',
      fechaIngreso: { toDate: () => new Date() },
      fechaSalida: null,
      personaRetira: '',
      observacionesFinales: '',
      recomendaciones: '',
      actividades: initialActividades,
      historialEstados: initialHistory,
      fotosLados: datosOrden.fotosLados || { frontal: '', lateralIzquierdo: '', lateralDerecho: '', trasera: '' },
      fotosIngreso: datosOrden.fotosIngreso || [],
      fotosSalida: [],
      creadoPor: 'Sistema'
    };
    orders.unshift(newOrder);
    saveLocalOrders(orders);
    return newOrder;
  }
}

export async function obtenerOrdenes() {
  if (isFirebaseConfigured && db) {
    const q = query(collection(db, ORDERS_COLLECTION), orderBy('fechaIngreso', 'desc'));
    const snapshot = await getDocs(q);
    const ordenes = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    contarLectura(aproximarBytes(ordenes));
    return ordenes;
  } else {
    return getLocalOrders();
  }
}

export function escucharOrdenes(callback, onError) {
  if (isFirebaseConfigured && db) {
    const q = query(collection(db, ORDERS_COLLECTION), orderBy('fechaIngreso', 'desc'));
    let sesionActiva = true;
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        if (!sesionActiva) return;
        const ordenes = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        contarLectura(aproximarBytes(ordenes));
        callback(ordenes);
      },
      (err) => {
        console.warn('escucharOrdenes: error al escuchar las órdenes:', err);
        if (!sesionActiva) return;
        if (typeof onError === 'function') onError(err);
        // Fallback: si Firestore rechaza el acceso (reglas, red, permisos),
        // se intenta leer el espejo local para no dejar la pantalla en loading eterno.
        try {
          const local = getLocalOrders();
          if (local.length > 0) callback(local);
        } catch { /* silent */ }
      }
    );
    return () => { sesionActiva = false; unsubscribe(); };
  } else {
    const handler = () => {
      callback(getLocalOrders());
    };
    window.addEventListener('pan_sinai_orders_updated', handler);
    // El timeout de respaldo se cancela en el cleanup para no llamar
    // al callback después de desmontar.
    const reloj = setTimeout(() => callback(getLocalOrders()), 0);
    return () => {
      clearTimeout(reloj);
      window.removeEventListener('pan_sinai_orders_updated', handler);
    };
  }
}

export async function obtenerOrden(id) {
  if (isFirebaseConfigured && db) {
    const docRef = doc(db, ORDERS_COLLECTION, id);
    const docSnap = await getDoc(docRef);
    if (docSnap.exists()) {
      const orden = { id: docSnap.id, ...docSnap.data() };
      contarLectura(aproximarBytes(orden));
      return orden;
    }
    return null;
  } else {
    const orders = getLocalOrders();
    return orders.find(o => o.id === id) || null;
  }
}

// Escucha en tiempo real una orden específica. Devuelve una función para
// cancelar la suscripción. Usar en pantallas de detalle para que el usuario
// vea los cambios de estado hechos por otros usuarios sin recargar.
export function escucharOrdenIndividual(id, callback, onError) {
  if (!isFirebaseConfigured || !db) {
    const orden = obtenerOrden(id);
    if (orden) callback(orden);
    return () => {};
  }
  const docRef = doc(db, ORDERS_COLLECTION, id);
  let sesionActiva = true;
  const unsubscribe = onSnapshot(
    docRef,
    (snap) => {
      if (!sesionActiva) return;
      if (!snap.exists()) {
        callback(null);
        return;
      }
      callback({ id: snap.id, ...snap.data() });
    },
    (err) => {
      if (!sesionActiva) return;
      console.warn(`escucharOrdenIndividual(${id}): error:`, err?.message || err);
      if (typeof onError === 'function') onError(err);
      try {
        const orden = obtenerOrden(id);
        if (orden) callback(orden);
      } catch { /* silent */ }
    }
  );
  return () => { sesionActiva = false; unsubscribe(); };
}

// Campos que NUNCA se pueden actualizar con actualizarOrden (solo por caminos
// autorizados: cambiarEstado, finalizarTrabajo, cerrarOrden, etc.). Esto
// evita que un componente llame a updateDoc plano y salte las reglas de
// transición de estado o sobrescriba el historial.
const CAMPOS_BLOQUEADOS_ACTUALIZAR = ['estado', 'historialEstados', 'id', 'numeroOrden', 'creadoPor', 'fechaIngreso'];

export async function actualizarOrden(id, datos) {
  const datosLimpios = { ...datos };
  CAMPOS_BLOQUEADOS_ACTUALIZAR.forEach((campo) => {
    if (campo in datosLimpios) {
      delete datosLimpios[campo];
      console.warn(`[ordenes] campo bloqueado omitido en actualizarOrden(${id}): ${campo}`);
    }
  });
  if (datosLimpios.placa !== undefined && datosLimpios.placa !== null) {
    datosLimpios.placa = normalizarPlaca(datosLimpios.placa);
  }
  if (isFirebaseConfigured && db) {
    const docRef = doc(db, ORDERS_COLLECTION, id);
    await updateDoc(docRef, { ...datosLimpios, actualizadoEn: serverTimestamp() });
    contarEscritura(aproximarBytes(datosLimpios));
  } else {
    const orders = getLocalOrders();
    const index = orders.findIndex(o => o.id === id);
    if (index === -1) {
      throw new Error('Orden no encontrada');
    }
    orders[index] = { ...orders[index], ...datosLimpios };
    saveLocalOrders(orders);
  }
}

// Lee y escribe la orden de forma ATÓMICA. Todas las operaciones de estado y
// de cronómetro hacían leer → mutar → reescribir con updateDoc plano: dos
// pestañas (o dobles clics) se pisaban y la última escritura sobrevivía con la
// lectura vieja — transiciones inválidas, tiempos acumulados dos veces o
// entradas de historial duplicadas.
// El mutador recibe la orden vigente y devuelve los campos a guardar; si
// lanza, la transacción se revierte y el error llega al caller sin escribir
// nada. Las ramas de Firebase y local comparten la misma validación.
async function mutarOrden(id, mutador) {
  if (isFirebaseConfigured && db) {
    const ref = doc(db, ORDERS_COLLECTION, String(id));
    let cambios = null;
    const orden = await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error('Orden no encontrada');
      const actual = { id: snap.id, ...snap.data() };
      const propuestos = mutador(actual) || {};
      if (Object.keys(propuestos).length > 0) {
        cambios = propuestos;
        tx.update(ref, { ...propuestos, actualizadoEn: serverTimestamp() });
      }
      return actual;
    });
    contarLectura(aproximarBytes(orden));
    if (cambios) contarEscritura(aproximarBytes(cambios));
    return orden;
  }

  const orders = getLocalOrders();
  const index = orders.findIndex(o => String(o.id) === String(id));
  if (index === -1) throw new Error('Orden no encontrada');
  const orden = { ...orders[index] };
  const propuestos = mutador(orden) || {};
  if (Object.keys(propuestos).length > 0) {
    orders[index] = { ...orden, ...propuestos };
    saveLocalOrders(orders);
    return orders[index];
  }
  return orden;
}

export async function cambiarEstado(id, nuevoEstado, usuario = 'Administrador', motivo = '') {
  let contexto = null;
  const orden = await mutarOrden(id, (actual) => {
    const permitidos = TRANSICIONES_VALIDAS[actual.estado] || [];
    if (permitidos.length > 0 && !permitidos.includes(nuevoEstado)) {
      throw new Error(`Transición no válida de '${actual.estado}' a '${nuevoEstado}'.`);
    }
    contexto = { placa: actual.placa, desde: actual.estado };
    return {
      estado: nuevoEstado,
      historialEstados: [
        ...(actual.historialEstados || []),
        {
          estado: nuevoEstado,
          fecha: new Date().toISOString(),
          usuario,
          motivo: motivo || `Transición a ${nuevoEstado}`
        }
      ]
    };
  });

  registrarBitacora({
    tipo: TIPOS_BITACORA.ORDEN,
    accion: 'estado',
    detalle: `Cambió la orden ${id} de "${contexto.desde}" a "${nuevoEstado}"`,
    datos: { id, placa: contexto.placa, desde: contexto.desde, hacia: nuevoEstado, usuario, motivo: motivo || '' },
  });

  return orden;
}


export async function agregarActividad(ordenId, nuevaActividad) {
  return mutarOrden(ordenId, (orden) => {
    const actividad = {
      id: 'act-' + Date.now().toString(36),
      descripcion: nuevaActividad.descripcion,
      area: nuevaActividad.area || orden.areaPrincipal || 'General',
      mecanicoAsignado: nuevaActividad.mecanicoAsignado || orden.mecanicoAsignado || '',
      estado: 'pendiente',
      tiempoEstimadoMinutos: Number(nuevaActividad.tiempoEstimadoMinutos) || 60,
      tiempoRealMinutos: 0,
      observaciones: nuevaActividad.observaciones || ''
    };
    return { actividades: [...(orden.actividades || []), actividad] };
  });
}

export async function actualizarActividad(ordenId, actividadId, datosActualizados) {
  return mutarOrden(ordenId, (orden) => {
    const actividades = orden.actividades || [];
    if (!actividades.some(act => act.id === actividadId)) {
      throw new Error('La actividad indicada ya no existe en esta orden.');
    }
    return {
      actividades: actividades.map(act => (act.id === actividadId ? { ...act, ...datosActualizados } : act))
    };
  });
}

export async function iniciarActividad(ordenId, actividadId, mecanico) {
  return mutarOrden(ordenId, (orden) => {
    const actividades = orden.actividades || [];
    const objetivo = actividades.find(act => act.id === actividadId);
    if (!objetivo) throw new Error('La actividad indicada ya no existe en esta orden.');
    if (objetivo.estado === 'finalizado') {
      throw new Error(`La actividad "${objetivo.descripcion}" ya fue finalizada.`);
    }
    // Dos actividades en curso en la misma orden hacen doble cómputo de
    // horas hombre: aquí se garantiza a nivel de dato, no sólo en la UI.
    const otraEnCurso = actividades.find(act => act.id !== actividadId && act.estado === 'en_proceso');
    if (otraEnCurso) {
      throw new Error(
        `La actividad "${otraEnCurso.descripcion}" ya está en curso. Páusela o finalícela antes de iniciar otra.`
      );
    }

    const nuevas = actividades.map(act => {
      if (act.id !== actividadId) return act;
      return {
        ...act,
        estado: 'en_proceso',
        mecanicoAsignado: mecanico || act.mecanicoAsignado || orden.mecanicoAsignado,
        inicioHora: new Date().toISOString(),
        motivoPausa: ''
      };
    });

    const updates = { actividades: nuevas, trabajoEnCurso: true };
    if (!orden.trabajoEnCurso || !orden.tiempoInicioTrabajo) {
      updates.tiempoInicioTrabajo = marcaActual();
    }
    if (orden.estado === 'ingresado' || orden.estado === 'pendiente_diagnostico' || orden.estado === 'pausado' || orden.estado === 'esperando_repuestos') {
      updates.estado = 'en_proceso';
    }
    return updates;
  });
}

export async function pausarActividad(ordenId, actividadId, motivoPausa, observacionesPausa = '') {
  return mutarOrden(ordenId, (orden) => {
    const actividades = orden.actividades || [];
    const objetivo = actividades.find(act => act.id === actividadId);
    if (!objetivo) throw new Error('La actividad indicada ya no existe en esta orden.');
    if (objetivo.estado === 'pausado') {
      throw new Error(`La actividad "${objetivo.descripcion}" ya está pausada.`);
    }
    if (objetivo.estado === 'finalizado') {
      throw new Error(`La actividad "${objetivo.descripcion}" ya fue finalizada; no se puede pausar.`);
    }

    const nuevas = actividades.map(act => {
      if (act.id !== actividadId) return act;
      const parcial = act.estado === 'en_proceso' ? minutosDesde(act.inicioHora) : 0;
      return {
        ...act,
        estado: 'pausado',
        tiempoRealMinutos: (Number(act.tiempoRealMinutos) || 0) + parcial,
        inicioHora: null,
        motivoPausa,
        observaciones: observacionesPausa ? `${act.observaciones || ''}\n[Pausa: ${motivoPausa}] ${observacionesPausa}` : act.observaciones
      };
    });

    const todasPausadasRepuestos = nuevas.every(a => a.estado === 'pausado' && a.motivoPausa === 'esperando_repuestos');
    const updates = { actividades: nuevas, trabajoEnCurso: false };
    if (motivoPausa === 'esperando_repuestos' || todasPausadasRepuestos) {
      updates.estado = 'esperando_repuestos';
    } else {
      updates.estado = 'pausado';
    }
    return updates;
  });
}

export async function finalizarActividad(ordenId, actividadId, notasFinales = '', minutosRegistrados = 0) {
  return mutarOrden(ordenId, (orden) => {
    const actividadesBase = orden.actividades || [];
    const objetivo = actividadesBase.find(act => act.id === actividadId);
    if (!objetivo) throw new Error('La actividad indicada ya no existe en esta orden.');
    // Re-finalizar desde otro dispositivo/clic duplicado volvía a sumar el
    // tiempo a la orden y reescribía las observaciones.
    if (objetivo.estado === 'finalizado') {
      throw new Error(`La actividad "${objetivo.descripcion}" ya fue finalizada.`);
    }

    let sumaMinutos = 0;
    const actividades = actividadesBase.map(act => {
      if (act.id !== actividadId) {
        sumaMinutos += Number(act.tiempoRealMinutos) || 0;
        return act;
      }

      let tiempoAct;
      if (minutosRegistrados > 0) {
        tiempoAct = minutosRegistrados;
      } else if (act.estado === 'en_proceso' && act.inicioHora) {
        tiempoAct = (Number(act.tiempoRealMinutos) || 0) + minutosDesde(act.inicioHora);
      } else {
        tiempoAct = Number(act.tiempoRealMinutos) || Number(act.tiempoEstimadoMinutos) || 30;
      }
      sumaMinutos += tiempoAct;
      return {
        ...act,
        estado: 'finalizado',
        tiempoRealMinutos: tiempoAct,
        inicioHora: null,
        observaciones: notasFinales ? `${act.observaciones || ''}\n[Finalizado]: ${notasFinales}` : act.observaciones
      };
    });

    return {
      actividades,
      tiempoRealMinutos: sumaMinutos
    };
  });
}

// Reabre una actividad ya finalizada y la deja en 'pendiente' para que pueda
// iniciarse de nuevo. Existe porque una actividad finalizada no ofrece botones
// en la UI y iniciarActividad() la rechaza: sin esta función, quien elegía
// "Mantener en taller" al completar el trabajo quedaba bloqueado y sólo un
// administrador podía destrabar la OT desde el detalle de la orden.
// Se conserva el tiempo acumulado (se sigue sumando al re-finalizar) y queda
// constancia en las observaciones.
export async function reabrirActividad(ordenId, actividadId, motivo = '') {
  let contexto = null;
  await mutarOrden(ordenId, (orden) => {
    const actividades = orden.actividades || [];
    const objetivo = actividades.find(act => act.id === actividadId);
    if (!objetivo) throw new Error('La actividad indicada ya no existe en esta orden.');
    if (objetivo.estado !== 'finalizado') {
      throw new Error(`La actividad "${objetivo.descripcion}" no está finalizada.`);
    }
    contexto = { descripcion: objetivo.descripcion };

    return {
      actividades: actividades.map(act => {
        if (act.id !== actividadId) return act;
        return {
          ...act,
          estado: 'pendiente',
          inicioHora: null,
          motivoPausa: '',
          observaciones: `${act.observaciones ? `${act.observaciones}\n` : ''}[Reabierta]: ${motivo || 'Reabierta para continuar el trabajo en taller'}`
        };
      })
    };
  });

  registrarBitacora({
    tipo: TIPOS_BITACORA.ORDEN,
    accion: 'estado',
    detalle: `Reabrió la actividad "${contexto?.descripcion || ''}" de la orden ${ordenId}`,
    datos: { id: ordenId, actividad: contexto?.descripcion || '', motivo: motivo || '' },
  });

  return contexto;
}

export async function iniciarTrabajo(id) {
  return mutarOrden(id, (orden) => {
    // Doble clic o dos dispositivos: sin esta guarda, cada clic sumaba una
    // entrada más al historial y reiniciaba el cronómetro.
    if (orden.estado === 'en_proceso' && orden.trabajoEnCurso) {
      throw new Error('El trabajo de esta orden ya está en curso.');
    }
    return {
      estado: 'en_proceso',
      tiempoInicioTrabajo: marcaActual(),
      trabajoEnCurso: true,
      historialEstados: [
        ...(orden.historialEstados || []),
        {
          estado: 'en_proceso',
          fecha: new Date().toISOString(),
          usuario: orden.mecanicoAsignado || 'Taller',
          motivo: 'Inicio general de trabajos mecánicos'
        }
      ]
    };
  });
}

export async function pausarTrabajo(id, minutosAcumulados, motivo = 'esperando_repuestos') {
  return mutarOrden(id, (orden) => {
    if (orden.estado !== 'en_proceso' && !orden.trabajoEnCurso) {
      throw new Error('Esta orden no tiene trabajo en curso para pausar.');
    }
    const estadoDestino = motivo === 'esperando_repuestos' ? 'esperando_repuestos' : 'pausado';
    return {
      estado: estadoDestino,
      motivoPausa: motivo,
      tiempoRealMinutos: minutosRealesDeOrden(orden, minutosAcumulados),
      tiempoInicioTrabajo: null,
      trabajoEnCurso: false,
      historialEstados: [
        ...(orden.historialEstados || []),
        {
          estado: estadoDestino,
          fecha: new Date().toISOString(),
          usuario: orden.mecanicoAsignado || 'Taller',
          motivo: `Pausado por: ${motivo}`
        }
      ]
    };
  });
}

export async function finalizarTrabajo(id, minutosTotal, detalleCierre = {}) {
  return mutarOrden(id, (orden) => {
    // Un segundo cierre (doble clic u otra pestaña) reescribía el resumen y
    // agregaba otra entrada de finalización al historial.
    if (['finalizado', 'listo_entrega', 'entregado'].includes(orden.estado)) {
      throw new Error(`La orden ya está en estado '${orden.estado}'; no se puede finalizar de nuevo.`);
    }
    const {
      trabajoRealizado = '', valeBodega = '', detalleRepuestos = '', repuestos = [], justificacionCierre = ''
    } = detalleCierre;
    const resumenRepuestos = repuestos.length
      ? ` | Repuestos: ${repuestos.map(r => r.descripcion).join(', ')}`
      : '';
    const cierreIncompleto = justificacionCierre
      ? ` | CIERRE INCOMPLETO justificado: ${justificacionCierre}`
      : '';

    return {
      estado: 'finalizado',
      tiempoFinTrabajo: marcaActual(),
      tiempoRealMinutos: minutosRealesDeOrden(orden, minutosTotal),
      tiempoInicioTrabajo: null,
      trabajoEnCurso: false,
      ...(trabajoRealizado ? { trabajoRealizado } : {}),
      ...(valeBodega ? { valeBodega } : {}),
      ...(detalleRepuestos ? { detalleRepuestos } : {}),
      ...(repuestos.length ? { repuestos } : {}),
      ...(justificacionCierre ? { justificacionCierre } : {}),
      ...(trabajoRealizado || valeBodega ? { finalizadoPor: orden.mecanicoAsignado || 'Taller' } : {}),
      historialEstados: [
        ...(orden.historialEstados || []),
        {
          estado: 'finalizado',
          fecha: new Date().toISOString(),
          usuario: orden.mecanicoAsignado || 'Taller',
          motivo: trabajoRealizado
            ? `Trabajo finalizado: ${trabajoRealizado}${valeBodega ? ` | Vale de bodega: ${valeBodega}` : ''}${resumenRepuestos}${cierreIncompleto}`
            : `Finalización de todas las actividades mecánicas${cierreIncompleto}`
        }
      ]
    };
  });
}

export async function reactivarOrden(id, usuario = 'Taller', justificacion = '') {
  const motivo = (justificacion || '').trim();
  if (!motivo) throw new Error('La justificación de reactivación es obligatoria.');

  return mutarOrden(id, (orden) => {
    if (orden.estado !== 'finalizado' && orden.estado !== 'listo_entrega') {
      throw new Error(`Solo se pueden reactivar órdenes finalizadas o listas para entrega (estado actual: ${orden.estado}).`);
    }
    return {
      estado: 'en_proceso',
      trabajoEnCurso: false,
      tiempoInicioTrabajo: null,
      historialEstados: [
        ...(orden.historialEstados || []),
        {
          estado: 'en_proceso',
          fecha: new Date().toISOString(),
          usuario,
          motivo: `OT reactivada: ${motivo}`
        }
      ],
      reactivaciones: [
        ...(orden.reactivaciones || []),
        { fecha: new Date().toISOString(), usuario, justificacion: motivo }
      ]
    };
  });
}

export async function marcarListoParaEntrega(id, motivo = '') {
  return mutarOrden(id, (orden) => {
    const permitidos = TRANSICIONES_VALIDAS[orden.estado] || [];
    if (!permitidos.includes('listo_entrega')) {
      throw new Error(
        `No se puede pasar a "Listo para Entrega" desde el estado '${orden.estado}'.`
      );
    }
    return {
      estado: 'listo_entrega',
      historialEstados: [
        ...(orden.historialEstados || []),
        {
          estado: 'listo_entrega',
          fecha: new Date().toISOString(),
          usuario: 'Administración',
          motivo: motivo || 'Control de calidad aprobado, listo para que el motorista retire la unidad'
        }
      ]
    };
  });
}

export async function cerrarOrden(id, datosCierre) {
  return mutarOrden(id, (orden) => {
    const permitidos = TRANSICIONES_VALIDAS[orden.estado] || [];
    if (!permitidos.includes('entregado')) {
      throw new Error(
        `No se puede entregar una orden en estado '${orden.estado}'. Debe estar "Listo para Entrega".`
      );
    }

    return {
      estado: 'entregado',
      fechaSalida: isFirebaseConfigured && db ? serverTimestamp() : { toDate: () => new Date() },
      personaRetira: datosCierre.personaRetira || '',
      empleadoDespacha: datosCierre.empleadoDespacha || '',
      observacionesFinales: datosCierre.observacionesFinales || '',
      recomendaciones: datosCierre.recomendaciones || '',
      historialEstados: [
        ...(orden.historialEstados || []),
        {
          estado: 'entregado',
          fecha: new Date().toISOString(),
          usuario: datosCierre.empleadoDespacha || datosCierre.empleadoEntrega || 'Recepción',
          motivo: `Vehículo entregado a: ${datosCierre.personaRetira || 'Conductor'}`
        }
      ]
    };
  });
}

export async function eliminarOrden(id) {
  if (isFirebaseConfigured && db) {
    await deleteDoc(doc(db, ORDERS_COLLECTION, id));
    contarEscritura();
    registrarBitacora({
      tipo: TIPOS_BITACORA.ORDEN,
      accion: 'eliminar',
      detalle: `Eliminó la orden ${id}`,
      datos: { id },
    });
  } else {
    let orders = getLocalOrders();
    orders = orders.filter(o => o.id !== id);
    saveLocalOrders(orders);
  }
}

export async function buscarPorPlaca(placa) {
  const placaNorm = normalizarPlaca(placa);
  if (isFirebaseConfigured && db) {
    const q = query(collection(db, ORDERS_COLLECTION), where('placa', '==', placaNorm));
    const snapshot = await getDocs(q);
    const ordenes = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    contarLectura(aproximarBytes(ordenes));
    return ordenes;
  } else {
    const orders = getLocalOrders();
    return orders.filter(o => normalizarPlaca(o.placa) === placaNorm);
  }
}
