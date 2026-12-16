import { normalizarPlaca } from '../utils/placas';
import { subirFoto, eliminarFoto, eliminarCarpeta } from '../firebase/storageService';
import { buscarPorPlaca, actualizarOrden } from '../firebase/ordenesService';
import { pesoFotosDe } from '../firebase/fotosConfig';
import { db, isFirebaseConfigured } from '../firebase/config';
import { doc, getDoc, setDoc, deleteDoc, collection, getDocs } from 'firebase/firestore';
import { contarLectura, contarEscritura, aproximarBytes } from './metricasService';
import { registrarBitacora, TIPOS_BITACORA } from './bitacoraService';

export const LADOS_VEHICULO = ['frontal', 'lateralIzquierdo', 'lateralDerecho', 'trasera'];

const COLECCION = 'vehiculos_fotos_base';
const LOCAL_KEY = 'pan_sinai_fotos_base_v1';

function registroVacio(placa) {
  return {
    placa: normalizarPlaca(placa),
    frontal: '',
    lateralIzquierdo: '',
    lateralDerecho: '',
    trasera: '',
    actualizadoEn: '',
    actualizadoPor: ''
  };
}

function leerLocal(placa) {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    const todo = raw ? JSON.parse(raw) : {};
    return todo[normalizarPlaca(placa)] || registroVacio(placa);
  } catch (e) {
    console.warn('Error leyendo base de fotos local:', e);
    return registroVacio(placa);
  }
}

function guardarLocal(registro) {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    const todo = raw ? JSON.parse(raw) : {};
    todo[registro.placa] = registro;
    localStorage.setItem(LOCAL_KEY, JSON.stringify(todo));
  } catch (e) {
    console.error('Error guardando base de fotos local:', e);
  }
}

function borrarLocal(placa) {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    if (!raw) return;
    const todo = JSON.parse(raw);
    delete todo[normalizarPlaca(placa)];
    localStorage.setItem(LOCAL_KEY, JSON.stringify(todo));
  } catch (e) {
    console.warn('Error limpiando registro local de fotos:', e);
  }
}

// --- Caché de lectura ----------------------------------------------------
// Cada registro trae las 4 fotos en base64 (70–244 KB) y Firestore lo entrega
// entero en cada lectura. Sin caché, cada pantalla que mostraba fotos volvía a
// bajar el mismo documento en cada montaje.
//
//  * memoria: vive con la pestaña (TTL de 60 s): entrar y salir de la ficha
//    no toca la red;
//  * espejo local: se escribe en cada lectura y guardado, de modo que un
//    arranque frío pinta al instante lo último visto mientras Firestore
//    revalida en segundo plano (ver suscribirFotosBase).
const TTL_MEMORIA_MS = 60_000;
const memoria = new Map(); // clave normalizada -> { registro, leidoEn }
const oyentes = new Map(); // clave normalizada -> Set<callback>

function clonarRegistro(reg) {
  return reg ? { ...reg, hashes: { ...(reg.hashes || {}) } } : reg;
}

/** Un registro "con contenido" es uno que alguien guardó alguna vez. */
function registroConContenido(reg) {
  return Boolean(reg && reg.actualizadoEn);
}

function enMemoria(key) {
  const entrada = memoria.get(key);
  return entrada && Date.now() - entrada.leidoEn < TTL_MEMORIA_MS
    ? entrada.registro
    : null;
}

function ponerEnMemoria(key, reg) {
  memoria.set(key, { registro: clonarRegistro(reg), leidoEn: Date.now() });
}

function invalidarMapaEstado() {
  mapaFotosCache = { mapa: null, leidoEn: 0 };
}

function avisarOyentes(key, reg) {
  const set = oyentes.get(key);
  if (!set) return;
  for (const cb of set) {
    try {
      cb(clonarRegistro(reg));
    } catch (e) {
      console.warn('Error avisando un cambio de fotos:', e);
    }
  }
}

export async function obtenerFotosBase(placa, { forzarRed = false } = {}) {
  if (!placa) return registroVacio('');
  const key = normalizarPlaca(placa);

  // Memoria fresca (misma pestaña, < 60 s). `forzarRed` la salta: las
  // escrituras necesitan el estado real antes de fusionar cambios.
  if (!forzarRed) {
    const cache = enMemoria(key);
    if (cache) return clonarRegistro(cache);
  }

  if (isFirebaseConfigured && db) {
    try {
      const snap = await getDoc(doc(db, COLECCION, key));
      const reg = snap.exists() ? { placa: key, ...snap.data() } : registroVacio(key);
      contarLectura(aproximarBytes(reg));
      ponerEnMemoria(key, reg);
      guardarLocal(reg); // espejo para el próximo arranque frío
      avisarOyentes(key, reg);
      return clonarRegistro(reg);
    } catch (e) {
      console.warn('Error leyendo base de fotos en Firebase, usando local:', e);
      return leerLocal(key);
    }
  }
  return leerLocal(key);
}

/**
 * Lee la base fotográfica de una placa y mantiene la vista al día.
 *
 * A diferencia de `obtenerFotosBase`, pinta **al instante** con lo último
 * conocido (memoria o espejo local) y en segundo plano revalida con Firestore:
 * si el registro cambió (otro usuario, otra pestaña) vuelve a avisar. Así las
 * fotos no esperan la red en cada montaje.
 *
 * @param {string} placa
 * @param {(registro: object) => void} cb se llama con cada versión nueva
 * @returns {() => void} cancelar la suscripción
 */
export function suscribirFotosBase(placa, cb) {
  const key = normalizarPlaca(placa);
  if (!key) {
    cb(registroVacio(''));
    return () => {};
  }

  // 1) Pintado inmediato con lo último visto, aunque tenga más de 60 s:
  //    mejor la última foto conocida que un hueco vacío mientras hay red.
  let ultimo = memoria.get(key)?.registro || leerLocal(key);
  if (registroConContenido(ultimo)) {
    cb(clonarRegistro(ultimo));
  } else {
    ultimo = null;
  }

  // 2) Revalidación: sin memoria fresca Firestore responde y, además de
  //    resolver, avisa a los oyentes de la placa.
  let vivo = true;
  obtenerFotosBase(key)
    .then((reg) => {
      if (!vivo || !reg) return;
      if (!ultimo || reg.actualizadoEn !== ultimo.actualizadoEn) {
        ultimo = reg;
        cb(reg);
      }
    })
    .catch((e) => {
      console.warn('No se pudieron leer las fotos de la base:', e);
      // Sin nada que mostrar se limpia el estado (como antes), para no
      // dejar el esqueleto girando para siempre ante un fallo de red.
      if (vivo && !ultimo) cb(registroVacio(key));
    });

  // 3) Cualquier lectura posterior (esta u otra pantalla) actualiza la vista.
  const notificar = (reg) => {
    if (!vivo) return;
    if (!ultimo || reg.actualizadoEn !== ultimo.actualizadoEn) {
      ultimo = reg;
      cb(reg);
    }
  };
  let set = oyentes.get(key);
  if (!set) {
    set = new Set();
    oyentes.set(key, set);
  }
  set.add(notificar);

  return () => {
    vivo = false;
    set.delete(notificar);
    if (!set.size) oyentes.delete(key);
  };
}

function estadoDesdeRegistro(registro) {
  const faltantes = LADOS_VEHICULO.filter((lado) => !registro[lado]);
  return {
    total: LADOS_VEHICULO.length,
    completas: LADOS_VEHICULO.length - faltantes.length,
    faltantes,
    completo: faltantes.length === 0,
  };
}

// El mapa de estado (¿qué vehículos tienen sus 4 fotos?) se calcula
// recorriendo TODA la colección con todas las fotos: sin esta caché, cada
// cambio de sección en Administración volvía a descargar la flota entera.
let mapaFotosCache = { mapa: null, leidoEn: 0 };
const TTL_MAPA_MS = 60_000;

export async function mapaEstadoFotos() {
  if (mapaFotosCache.mapa && Date.now() - mapaFotosCache.leidoEn < TTL_MAPA_MS) {
    return { ...mapaFotosCache.mapa };
  }

  const mapa = {};
  // Si Firestore falla, el resultado (solo espejo local) es degradado: se
  // devuelve como antes pero sin cachearlo, para reintentar en la próxima.
  let cacheable = true;

  if (isFirebaseConfigured && db) {
    try {
      const snap = await getDocs(collection(db, COLECCION));
      const crudos = [];
      snap.forEach((d) => {
        const dato = d.data();
        crudos.push(dato);
        mapa[d.id] = estadoDesdeRegistro({ ...dato, placa: d.id });
      });
      contarLectura(aproximarBytes(crudos)); 
      mapaFotosCache = { mapa, leidoEn: Date.now() };
      return { ...mapa };
    } catch (e) {
      console.warn('Error leyendo estado fotográfico de la flota:', e);
      cacheable = false;
    }
  }

  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    const todo = raw ? JSON.parse(raw) : {};
    for (const [placa, reg] of Object.entries(todo)) {
      mapa[placa] = estadoDesdeRegistro(reg || {});
    }
  } catch (e) {
    console.warn('Error leyendo estado fotográfico local:', e);
  }
  if (cacheable) mapaFotosCache = { mapa, leidoEn: Date.now() };
  return { ...mapa };
}

/**
 * Causa corta de un fallo de subida para el aviso del operario: el mensaje
 * que traiga el error (ya redactado en lenguaje claro por storageService) o,
 * en su defecto, el nombre técnico del fallo.
 *
 * @param {any} err
 * @returns {string} p. ej. "no se pudo leer la foto en el dispositivo (NotReadableError)"
 */
function motivoDeError(err) {
  const texto = String(err?.message || err?.name || 'fallo interno').trim();
  return texto.length > 110 ? `${texto.slice(0, 107)}…` : texto;
}

export async function guardarFotosBase(placa, cambios = {}, usuario = '') {
  const key = normalizarPlaca(placa);
  if (!key) throw new Error('Se requiere la placa para actualizar la base fotográfica');

  // Lectura sin caché: es una lectura-escritura y debe partir del estado real
  // de Firestore para no devolver fotos de otros usuarios al fusionar.
  const actual = await obtenerFotosBase(key, { forzarRed: true });
  const nuevo = { ...actual, placa: key };
  const hashes = { ...actual.hashes };
  const errores = [];
  let huboCambiosDeArchivo = false;

  for (const lado of LADOS_VEHICULO) {
    const val = cambios[lado];
    if (val === undefined || val === null) continue;

    if (val === '') {
      if (actual[lado] && actual[lado].startsWith('http')) {
        await eliminarFoto(actual[lado]);
      }
      nuevo[lado] = '';
      hashes[lado] = '';
      continue;
    }

    if (typeof val === 'string') {
      nuevo[lado] = val;
      continue;
    }

    huboCambiosDeArchivo = true;
    try {
      const url = await subirFoto(val, key, lado, {
        carpeta: 'vehiculos',
        nombreFijo: true,
        urlAnterior: actual[lado] || '',
      });
      if (url) {
        nuevo[lado] = url;
        const hashNuevo = cambios.hashes && cambios.hashes[lado];
        if (hashNuevo) hashes[lado] = hashNuevo;
      } else {
        errores.push(`${lado} (la preparación de la foto no devolvió resultado)`);
        nuevo[lado] = actual[lado] || '';
      }
    } catch (err) {
      console.error(`Error subiendo foto ${lado} de ${key}:`, err);
      errores.push(`${lado} (${motivoDeError(err)})`);
      nuevo[lado] = actual[lado] || '';
    }
  }

  // Si se intentó subir al menos una foto nueva y todas fallaron, no se guarda
  // el registro para evitar perder fotos previas sin advertencia.
  if (huboCambiosDeArchivo && errores.length === LADOS_VEHICULO.filter(l => cambios[l] !== undefined && cambios[l] !== null && typeof cambios[l] !== 'string').length) {
    return { registro: actual, errores, falloTotal: true };
  }

  nuevo.hashes = hashes;
  nuevo.actualizadoEn = new Date().toISOString();
  nuevo.actualizadoPor = usuario || '';

  // Si la nube rechaza la escritura (sesión sin permiso, documento sobre el
  // límite de 1 MB o sin conexión) la foto queda sólo en este dispositivo:
  // se avisa a la pantalla en lugar de fingir que se guardó.
  let guardadoEnNube = true;
  let motivoNube = '';
  if (isFirebaseConfigured && db) {
    try {
      await setDoc(doc(db, COLECCION, key), nuevo);
      contarEscritura(aproximarBytes(nuevo));
      const cambiados = LADOS_VEHICULO.filter(
        (lado) => (nuevo[lado] || '') !== (actual[lado] || ''),
      );
      if (cambiados.length) {
        registrarBitacora({
          tipo: TIPOS_BITACORA.FOTO,
          accion: 'actualizar',
          detalle: `Actualizó la base fotográfica de ${key}: ${cambiados.join(', ')}`,
          datos: {
            placa: key,
            costados: cambiados,
            por: usuario || '',
            completas: LADOS_VEHICULO.filter((l) => nuevo[l]).length,
          },
        });
      }
    } catch (e) {
      console.warn('Error guardando base de fotos en Firebase, usando local:', e);
      guardadoEnNube = false;
      motivoNube =
        e?.code === 'permission-denied'
          ? 'permiso denegado (cuenta sin permiso de escritura o fotos que exceden el límite del documento)'
          : motivoDeError(e);
    }
  }

  // Cualquier camino de guardado deja la memoria, el espejo local y el mapa
  // de estado al día, y avisa a las pantallas suscritas a esta placa.
  ponerEnMemoria(key, nuevo);
  guardarLocal(nuevo);
  avisarOyentes(key, nuevo);
  invalidarMapaEstado();

  return { registro: nuevo, errores, guardadoEnNube, motivoNube };
}

export async function eliminarFotosVehiculo(placa) {
  const key = normalizarPlaca(placa);
  if (!key) {
    return { archivosBorrados: 0, registroEliminado: false, ordenesLimpiadas: 0, bytesLiberados: 0 };
  }

  let archivosBorrados = 0;
  let ordenesLimpiadas = 0;
  let bytesLiberados = 0;

  if (isFirebaseConfigured) {
    archivosBorrados += await eliminarCarpeta(`vehiculos/${key}`);
    archivosBorrados += await eliminarCarpeta(`ordenes/${key}`);
  }

  if (isFirebaseConfigured && db) {
    try {
      const ordenes = await buscarPorPlaca(key);
      for (const orden of ordenes) {
        const tieneFotos =
          Object.values(orden.fotosLados || {}).some(Boolean) ||
          (orden.fotosIngreso?.length || 0) > 0 ||
          (orden.fotosSalida?.length || 0) > 0;
        if (!tieneFotos) continue;

        bytesLiberados += pesoFotosDe(orden);
        await actualizarOrden(orden.id, {
          fotosLados: { frontal: '', lateralIzquierdo: '', lateralDerecho: '', trasera: '' },
          fotosIngreso: [],
          fotosSalida: [],
        });
        ordenesLimpiadas += 1;
      }
    } catch (e) {
      console.warn('No se pudieron limpiar las fotos de las órdenes de', key, e);
    }
  }

  let registroEliminado = false;
  if (isFirebaseConfigured && db) {
    try {
      await deleteDoc(doc(db, COLECCION, key));
      contarEscritura();
      registroEliminado = true;
    } catch (e) {
      console.warn('No se pudo eliminar el documento de fotos:', e);
    }
  }

  borrarLocal(key);
  memoria.delete(key);
  invalidarMapaEstado();

  registrarBitacora({
    tipo: TIPOS_BITACORA.FOTO,
    accion: 'eliminar',
    detalle: `Eliminó la base fotográfica completa de ${key} (${archivosBorrados} archivo(s))`,
    datos: { placa: key, archivosBorrados, ordenesLimpiadas, bytesLiberados },
  });

  return { archivosBorrados, registroEliminado, ordenesLimpiadas, bytesLiberados };
}
