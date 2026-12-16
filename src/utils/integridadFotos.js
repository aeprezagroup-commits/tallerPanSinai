/**
 * Integridad de la base fotográfica.
 *
 * Dos defectos observados en producción con fotos tomadas desde el celular:
 *
 *  1. fotos que llegan **sin contenido** (el sensor aún no exponía o el lente
 *     estaba tapado) y se guardaban igual, quedando un hueco negro que la app
 *     contaba como "foto válida";
 *  2. la **misma foto guardada en dos costados** (trasera = lateral derecho),
 *     que sólo se detectaba en la ficha del vehículo y no en el resto de
 *     pantallas.
 *
 * Este módulo centraliza las dos comprobaciones para que todas las pantallas
 * (ingreso, detalle de orden, entrega y ficha) se comporten igual.
 */

/** Umbral de brillo medio (0-255) por debajo del cual una foto se considera oscura. */
const UMBRAL_BRILLO = 12;
/** Umbral de desviación típica del brillo: por debajo, la imagen es plana. */
const UMBRAL_DESVIACION = 8;
/** Lado de la miniatura con la que se muestrea el contenido. */
const LADO_MUESTRA = 32;

export const MENSAJE_FOTO_SIN_CONTENIDO =
  'La foto salió casi negra: revisa la luz del lugar o vuelve a tomarla.';

/**
 * Error pensado para el operario: su mensaje se muestra tal cual en el aviso,
 * mientras que los errores técnicos (red, Storage, Firestore) siguen
 * enmascarados detrás de un mensaje genérico en cada pantalla.
 */
export class ErrorFoto extends Error {
  constructor(mensaje) {
    super(mensaje);
    this.name = 'ErrorFoto';
  }
}

/**
 * Mensaje que ve el operario: el de la app si la foto es el problema, o el
 * respaldo genérico si el fallo es técnico.
 *
 * @param {unknown} err error capturado
 * @param {string} respaldo mensaje genérico de la pantalla
 * @returns {string}
 */
export function mensajeParaOperario(err, respaldo) {
  return err instanceof ErrorFoto ? err.message : respaldo;
}

/**
 * Calcula la huella de un archivo para detectar la misma imagen en dos
 * costados. Usa SHA-256 si el navegador lo permite y, si no, FNV-1a (suficiente
 * para comparar archivos del mismo dispositivo).
 *
 * @param {File|Blob} archivo
 * @returns {Promise<string>} huella en hexadecimal, o '' si no se pudo calcular
 */
export async function hashArchivo(archivo) {
  if (!archivo) return '';
  try {
    const buffer = await archivo.arrayBuffer();
    if (window.crypto?.subtle?.digest) {
      const digest = await window.crypto.subtle.digest('SHA-256', buffer);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
    const bytes = new Uint8Array(buffer);
    let h = 0x811c9dc5;
    for (let i = 0; i < bytes.length; i += 1) {
      h ^= bytes[i];
      h = Math.imul(h, 0x01000193);
    }
    return `fnv1a-${h >>> 0}-${bytes.length}`;
  } catch {
    return '';
  }
}

/**
 * Indica si la misma imagen ya está guardada en **otro** costado.
 *
 * @param {string} hash huella de la foto que se va a guardar
 * @param {Record<string,string>} hashesPrevios mapa `hashes` del registro (o de
 *   las fotos elegidas en la sesión)
 * @param {string} ladoActual costado que se está editando (se excluye)
 * @returns {string} el costado que ya la tiene, o '' si es única
 */
export function ladoRepetido(hash, hashesPrevios = {}, ladoActual = '') {
  if (!hash || !hashesPrevios) return '';
  return (
    Object.keys(hashesPrevios).find(
      (lado) =>
        lado !== ladoActual &&
        Boolean(hashesPrevios[lado]) &&
        hashesPrevios[lado] === hash,
    ) || ''
  );
}

/**
 * ¿El gráfico recibido está prácticamente sin contenido (foto negra)?
 *
 * Se muestrea una miniatura de 32×32 (1024 píxeles), lo bastante barata para
 * cualquier móvil. Se marca sólo lo **oscuro y plano a la vez**: una foto
 * nocturna con faros o luces del taller tiene contraste y pasa el filtro.
 *
 * @param {CanvasImageSource} fuente canvas, Image o ImageBitmap ya decodificados
 * @returns {boolean} true si la foto no sirve
 */
export function fuenteSinContenido(fuente) {
  if (!fuente) return false;
  try {
    const mini = document.createElement('canvas');
    mini.width = LADO_MUESTRA;
    mini.height = LADO_MUESTRA;
    const ctx = mini.getContext('2d', { willReadFrequently: true });
    if (!ctx) return false;

    ctx.drawImage(fuente, 0, 0, LADO_MUESTRA, LADO_MUESTRA);
    const { data } = ctx.getImageData(0, 0, LADO_MUESTRA, LADO_MUESTRA);

    let suma = 0;
    let sumaCuadrados = 0;
    const pixeles = LADO_MUESTRA * LADO_MUESTRA;
    for (let i = 0; i < data.length; i += 4) {
      // Luminancia perceptiva (Rec. 709), el mismo criterio que usa el ojo.
      const brillo = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
      suma += brillo;
      sumaCuadrados += brillo * brillo;
    }

    const media = suma / pixeles;
    const varianza = Math.max(0, sumaCuadrados / pixeles - media * media);
    const desviacion = Math.sqrt(varianza);

    return media < UMBRAL_BRILLO && desviacion < UMBRAL_DESVIACION;
  } catch {
    // Sin acceso a los píxeles no se bloquea el guardado: mejor una foto dudosa
    // que impedir documentar una unidad.
    return false;
  }
}
