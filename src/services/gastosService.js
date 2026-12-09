import {
  collection,
  query,
  orderBy,
  onSnapshot,
  addDoc,
  updateDoc,
  deleteDoc,
  doc,
  serverTimestamp
} from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../firebase/config';
import { contarLectura, contarEscritura, aproximarBytes } from './metricasService';
import { registrarBitacora, TIPOS_BITACORA } from './bitacoraService';
import { formatearDinero } from '../utils/formato';

const GASTOS_COLLECTION = 'gastos_vehiculo';
const LOCAL_KEY = 'pan_sinai_gastos_v1';

export const CENTROS_COSTO = [
  'ADMINISTRATIVO',
  'AUDITORIA',
  'CARTONERA',
  'CHALATENANGO',
  'CONSTRUCCION',
  'ESTRUCTURA',
  'MAQUINARIA',
  'PESADO',
  'PUBLICIDAD',
  'SAN MIGUEL',
  'SAN SALVADOR',
  'SAN VICENTE',
  'SANEAMIENTO',
  'SANTA ANA',
  'SANTO DOMINGO',
  'SONSONATE',
  'TALLER AUTOMOTRIZ',
  'TERCEROS POR ACCIDENTES',
  'TALLER'
];

function getLocalGastos() {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_KEY)) || [];
  } catch {
    return [];
  }
}

function saveLocalGastos(lista) {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(lista));
  } catch (e) {
    console.warn('No se pudieron guardar los gastos en localStorage:', e);
  }
  window.dispatchEvent(new Event('pan_sinai_gastos_updated'));
}

export function montoConDescuento(g) {
  const base = Number(g?.monto) || 0;
  const desc = Number(g?.descuento) || 0;
  // Redondeo a 2 decimales: la resta en punto flotante dejaba artefactos
  // (0.30000000000000004) que se propagaban a totales y a la exportación.
  return Math.round(Math.max(0, base - desc) * 100) / 100;
}

export function escucharGastos(callback, onError) {
  if (isFirebaseConfigured && db) {
    const q = query(collection(db, GASTOS_COLLECTION), orderBy('fecha', 'desc'));
    return onSnapshot(
      q,
      (snapshot) => {
        const gastos = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
        contarLectura(aproximarBytes(gastos));
        callback(gastos);
      },
      (err) => {
        console.warn('escucharGastos: error al escuchar los gastos:', err);
        if (typeof onError === 'function') onError(err);
      }
    );
  }
  const handler = () => callback(getLocalGastos());
  window.addEventListener('pan_sinai_gastos_updated', handler);
  // Se cancela el timeout de respaldo si el listener se desmonta.
  const reloj = setTimeout(() => callback(getLocalGastos()), 0);
  return () => {
    clearTimeout(reloj);
    window.removeEventListener('pan_sinai_gastos_updated', handler);
  };
}

export async function guardarGasto(gasto) {
  const limpio = { ...gasto };

  // Validación de campos obligatorios antes de escribir en cualquier destino.
  const fecha = String(limpio.fecha || '').trim();
  const tipo = String(limpio.tipo || '').trim();
  const proveedor = String(limpio.proveedor || '').trim();
  const monto = Number(limpio.monto);
  const descuento = Number(limpio.descuento) || 0;
  const centroCosto = String(limpio.centroCosto || '').trim();

  if (!fecha) throw new Error('La fecha es obligatoria.');
  if (!tipo) throw new Error('El tipo de gasto es obligatorio.');
  if (!proveedor) throw new Error('El proveedor es obligatorio.');
  if (!Number.isFinite(monto) || monto < 0) throw new Error('El monto debe ser un número válido mayor o igual a 0.');
  if (!centroCosto) throw new Error('El centro de costo es obligatorio.');

  const montoFinal = Math.round(Math.max(0, monto - descuento) * 100) / 100;
  limpio.monto = montoFinal;
  limpio.descuento = descuento;

  if (isFirebaseConfigured && db) {
    await addDoc(collection(db, GASTOS_COLLECTION), { ...limpio, creadoEn: serverTimestamp() });
    contarEscritura(aproximarBytes(limpio));
    registrarBitacora({
      tipo: TIPOS_BITACORA.GASTO,
      accion: 'crear',
      detalle: `Registró un gasto de ${limpio.proveedor || 'sin proveedor'} por ${formatearDinero(limpio.monto)} (${limpio.unidad || 'sin unidad'})`,
      datos: { placa: limpio.unidad, proveedor: limpio.proveedor, monto: Number(limpio.monto) || 0 },
    });
  } else {
    const lista = getLocalGastos();
    lista.push({ id: `g-${Date.now()}`, ...limpio });
    saveLocalGastos(lista);
  }
}

export async function actualizarGasto(id, cambios) {
  if (isFirebaseConfigured && db) {
    await updateDoc(doc(db, GASTOS_COLLECTION, id), { ...cambios, actualizadoEn: serverTimestamp() });
    contarEscritura(aproximarBytes(cambios));
    registrarBitacora({
      tipo: TIPOS_BITACORA.GASTO,
      accion: 'editar',
      detalle: `Editó un gasto (${id})`,
      datos: { id, campos: Object.keys(cambios).slice(0, 12) },
    });
  } else {
    const lista = getLocalGastos().map(g => (g.id === id ? { ...g, ...cambios } : g));
    saveLocalGastos(lista);
  }
}

export async function eliminarGasto(id, motivo = '') {
  if (isFirebaseConfigured && db) {
    await deleteDoc(doc(db, GASTOS_COLLECTION, id));
    contarEscritura();
    registrarBitacora({
      tipo: TIPOS_BITACORA.GASTO,
      accion: 'eliminar',
      detalle: `Eliminó el gasto ${id}${motivo ? `. Justificación: ${motivo}` : ''}`,
      datos: { id, motivo: motivo || '' },
    });
  } else {
    saveLocalGastos(getLocalGastos().filter(g => g.id !== id));
  }
}
