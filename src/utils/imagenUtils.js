import {
  ErrorFoto,
  fuenteSinContenido,
  MENSAJE_FOTO_SIN_CONTENIDO,
} from './integridadFotos';

const MAX_DIMENSION = 1280;
const UMBRAL_JPEG_DIRECTO = 1.5 * 1024 * 1024;
/** Tiempo máximo que la app espera una foto antes de avisar al operario. */
const TIEMPO_MAX_PROCESO_MS = 45000;
const MENSAJE_FOTO_TARDIA =
  'La foto tardó demasiado en procesarse. Prueba con otra imagen o vuelve a tomarla.';

function esArchivoHeic(file) {
  const tipo = String(file?.type || '').toLowerCase();
  const nombre = String(file?.name || '').toLowerCase();
  return tipo.includes('heic') || tipo.includes('heif') || /\.(heic|heif)$/i.test(nombre);
}

function cargarConImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      if (!img.naturalWidth || !img.naturalHeight) {
        reject(new Error('Imagen sin dimensiones válidas'));
        return;
      }
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('No se pudo decodificar la imagen'));
    };
    img.src = url;
  });
}

async function decodificarNativo(blob) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      if (bitmap && bitmap.width > 0 && bitmap.height > 0) {
        return bitmap;
      }
      if (bitmap && typeof bitmap.close === 'function') bitmap.close();
    } catch {
      return await cargarConImage(blob);
    }
  }
  return await cargarConImage(blob);
}

async function convertirConHeicTo(file) {
  const { heicTo } = await import('heic-to');
  const blob = await heicTo({
    blob: file,
    type: 'image/jpeg',
    quality: 0.88,
  });
  if (!blob || blob.size === 0) {
    throw new Error('heic-to devolvió un resultado vacío');
  }
  return blob;
}

async function convertirConHeic2Any(file) {
  const modulo = await import('heic2any');
  const fn = [modulo.default, modulo.default?.default, modulo, globalThis.heic2any]
    .find((c) => typeof c === 'function');
  if (!fn) throw new Error('Decodificador heic2any no disponible');
  const resultado = await fn({
    blob: file,
    toType: 'image/jpeg',
    quality: 0.88,
  });
  const blob = Array.isArray(resultado) ? resultado[0] : resultado;
  if (!blob || blob.size === 0) {
    throw new Error('heic2any devolvió un resultado vacío');
  }
  return blob;
}

async function convertirHeicABlob(file) {
  try {
    return await convertirConHeicTo(file);
  } catch (errPrincipal) {
    try {
      return await convertirConHeic2Any(file);
    } catch {
      throw errPrincipal;
    }
  }
}

function dataUrlABlob(dataUrl) {
  const partes = dataUrl.split(',');
  const mime = partes[0].match(/:(.*?);/)?.[1] || 'image/jpeg';
  const binario = atob(partes[1]);
  const bytes = new Uint8Array(binario.length);
  for (let i = 0; i < binario.length; i += 1) {
    bytes[i] = binario.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

function canvasAJpegBlob(canvas, quality = 0.85) {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((blob) => {
        if (blob) {
          resolve(blob);
          return;
        }
        try {
          resolve(dataUrlABlob(canvas.toDataURL('image/jpeg', quality)));
        } catch (err) {
          reject(err);
        }
      }, 'image/jpeg', quality);
    } catch {
      try {
        resolve(dataUrlABlob(canvas.toDataURL('image/jpeg', quality)));
      } catch (err) {
        reject(err);
      }
    }
  });
}

/**
 * ¿Este archivo llegó sin contenido (foto casi negra)?
 *
 * Se decodifica sólo para mirar una miniatura de 32×32: el coste es de
 * milisegundos y evita que un hueco negro entre en la base como si fuera una
 * foto válida. Si el navegador no sabe decodificarlo no se bloquea nada.
 */
async function archivoSinContenido(file) {
  let fuente = null;
  try {
    fuente = await decodificarNativo(file);
    return fuenteSinContenido(fuente);
  } catch {
    return false;
  } finally {
    if (fuente && typeof fuente.close === 'function') fuente.close();
  }
}
async function procesarArchivoAJPEG(file) {
  if (!file) return file;

  const tipo = String(file.type || '').toLowerCase();
  const jpgPequenoSinProcesar =
    !esArchivoHeic(file) &&
    (tipo === 'image/jpeg' || tipo === 'image/jpg') &&
    file.size > 0 &&
    file.size <= UMBRAL_JPEG_DIRECTO;

  if (jpgPequenoSinProcesar) {
    // Se sube tal cual (no compensa un segundo reescalado), pero antes se
    // descarta si vino sin contenido: es el caso típico de la cámara del
    // celular, que entrega el primer fotograma antes de que el sensor exponga.
    if (await archivoSinContenido(file)) {
      throw new ErrorFoto(MENSAJE_FOTO_SIN_CONTENIDO);
    }
    return file;
  }

  let fuente = null;

  if (esArchivoHeic(file)) {
    try {
      fuente = await decodificarNativo(file);
    } catch {
      const jpegBlob = await convertirHeicABlob(file);
      fuente = await decodificarNativo(jpegBlob);
    }
  } else {
    try {
      fuente = await decodificarNativo(file);
    } catch (errNativo) {
      try {
        const jpegBlob = await convertirHeicABlob(file);
        fuente = await decodificarNativo(jpegBlob);
      } catch {
        throw errNativo;
      }
    }
  }

  try {
    const anchoOrig = fuente.width || fuente.naturalWidth;
    const altoOrig = fuente.height || fuente.naturalHeight;
    if (!anchoOrig || !altoOrig) {
      throw new Error('La imagen no tiene dimensiones válidas');
    }

    const escala = Math.min(1, MAX_DIMENSION / anchoOrig, MAX_DIMENSION / altoOrig);
    const width = Math.max(1, Math.round(anchoOrig * escala));
    const height = Math.max(1, Math.round(altoOrig * escala));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('No se pudo inicializar el procesador de imagen');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(fuente, 0, 0, width, height);

    // El canvas ya tiene el resultado final: si quedó plano y oscuro, la foto
    // de origen no sirve y no se sube.
    if (fuenteSinContenido(canvas)) {
      throw new ErrorFoto(MENSAJE_FOTO_SIN_CONTENIDO);
    }

    const blob = await canvasAJpegBlob(canvas, 0.85);
    canvas.width = 0;
    canvas.height = 0;

    const nombreBase = String(file.name || 'foto').replace(/\.[^.]+$/, '') || 'foto';
    return new File([blob], `${nombreBase}.jpg`, {
      type: 'image/jpeg',
      lastModified: Date.now(),
    });
  } finally {
    if (fuente && typeof fuente.close === 'function') {
      fuente.close();
    }
  }
}

/**
 * Protege el procesamiento contra bloqueos (decodificadores HEIC pesados,
 * imágenes de muy alta resolución): si no responde en el tiempo máximo, el
 * operario recibe un aviso en lugar de una tarjeta que se queda en
 * "Procesando…" para siempre.
 *
 * @param {Promise<any>} promesa tarea de procesamiento
 * @param {number} ms tiempo máximo en milisegundos
 * @returns {Promise<any>}
 */
function conLimiteDeTiempo(promesa, ms) {
  let reloj = null;
  const limite = new Promise((_, rechazar) => {
    reloj = setTimeout(() => rechazar(new ErrorFoto(MENSAJE_FOTO_TARDIA)), ms);
  });
  // Si gana el límite, la tarea original sigue en marcha: se le pone un
  // consumidor para que su eventual fallo no quede sin manejar.
  promesa.catch(() => {});
  return Promise.race([promesa, limite]).finally(() => clearTimeout(reloj));
}

/**
 * Convierte cualquier imagen a JPEG listo para guardar, descartando las que
 * llegan sin contenido. Nunca debe quedar sin respuesta: el llamador muestra
 * el estado "Procesando…" mientras corre.
 *
 * @param {File|Blob} file imagen de origen
 * @returns {Promise<File|Blob>} JPEG (o el archivo original si ya es JPEG pequeño)
 */
export async function archivoAJPEG(file) {
  return conLimiteDeTiempo(procesarArchivoAJPEG(file), TIEMPO_MAX_PROCESO_MS);
}
