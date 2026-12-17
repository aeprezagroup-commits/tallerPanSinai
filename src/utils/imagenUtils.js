import {
  ErrorFoto,
  fuenteSinContenido,
  MENSAJE_FOTO_SIN_CONTENIDO,
} from './integridadFotos';

const MAX_DIMENSION = 1280;
const UMBRAL_JPEG_DIRECTO = 1.5 * 1024 * 1024;
/** Tiempo máximo que la app espera una foto antes de avisar al operario. */
const TIEMPO_MAX_PROCESO_MS = 45000;
/**
 * Techo absoluto del proceso HEIC. Los pasos internos ya tienen su propio
 * tiempo máximo (4 s de decodificación nativa + 45 s de conversión + 25 s de
 * la vía `<img>`), así que este valor sólo cubre lo que ninguno alcanza a
 * frenar: garantiza que el operario nunca espera dos minutos por una foto.
 */
const TIEMPO_MAX_PROCESO_HEIC_MS = 90000;
/** Si createImageBitmap no responde a tiempo, se cae a la vía <img>. */
const TIEMPO_DECODE_MS = 12000;
/** Última vía de decodificación: tampoco se le permite colgarse. */
const TIEMPO_DECODE_IMG_MS = 25000;
/**
 * En algunos celulares `createImageBitmap` nunca responde con HEIC: se le da
 * poco tiempo y se pasa de inmediato a `<img>`, que sí lo decodifica donde el
 * navegador lo soporta. Así una espera infinita no retrasa toda la subida.
 */
const TIEMPO_DECODE_HEIC_MS = 4000;
/** El convertidor (decodificador WASM + reencodado) tampoco se cuelga. */
const TIEMPO_CONVERSION_HEIC_MS = 45000;
const MENSAJE_FOTO_HEIC_TARDIA =
  'Esta foto está en formato HEIC y la conversión no terminó a tiempo. ' +
  'Tómala con la cámara o elige una foto JPG.';
const MENSAJE_FOTO_SIN_ACCESO =
  'El celular no entregó la foto para leerla (permiso de lectura perdido). ' +
  'Vuelve a elegirla desde la galería o tómala con la cámara.';

/**
 * Detalle corto del archivo (formato y tamaño) para los avisos de fallo:
 * con eso, soporta identificar el problema sin pedir capturas de pantalla.
 *
 * @param {File|Blob} file
 * @returns {string} p. ej. "JPG · 6.1 MB"
 */
export function detalleFoto(file) {
  const tipo = String(file?.type || '').split('/')[1] || '';
  const nombre = String(file?.name || '');
  const punto = nombre.lastIndexOf('.');
  const extension = punto > 0 ? nombre.slice(punto + 1) : '';
  const formato = (tipo || (extension.length <= 5 ? extension : '') || 'formato desconocido').toUpperCase();
  const tamano = file?.size ? `${(file.size / (1024 * 1024)).toFixed(1)} MB` : 'tamaño desconocido';
  return `${formato} · ${tamano}`;
}

function esArchivoHeic(file) {
  const tipo = String(file?.type || '').toLowerCase();
  const nombre = String(file?.name || '').toLowerCase();
  return tipo.includes('heic') || tipo.includes('heif') || /\.(heic|heif)$/i.test(nombre);
}

/**
 * ¿La foto es HEIC/HEIF?
 *
 * Se mira primero el tipo y el nombre (rápido) y, si no dicen nada, las
 * primeras bytes del archivo: el celular a veces entrega la foto con el tipo
 * MIME vacío y con ese dato solo no se sabría que hay que convertirla.
 *
 * @param {File|Blob} file
 * @returns {Promise<boolean>}
 */
export async function esFotoHeic(file) {
  if (esArchivoHeic(file)) return true;
  try {
    const cabecera = new Uint8Array(await file.slice(0, 64).arrayBuffer());
    let texto = '';
    for (let i = 0; i < cabecera.length; i += 1) texto += String.fromCharCode(cabecera[i]);
    const marca = texto.slice(texto.indexOf('ftyp') + 4, texto.indexOf('ftyp') + 8).toLowerCase();
    if (['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis'].includes(marca)) return true;
    // Contenedor HEIF genérico: se acepta sólo si declara heic/heif entre sus
    // marcas compatibles (así un AVIF, que también usa mif1, queda fuera).
    if (marca === 'mif1' || marca === 'msf1') return /heic|heif/.test(texto.toLowerCase());
    return false;
  } catch {
    return false;
  }
}

/**
 * Corre una promesa con tiempo máximo: si no responde, se rechaza con el
 * error indicado. La tarea original queda abandonada pero con un consumidor,
 * para que su eventual fallo no quede sin manejar.
 *
 * @param {Promise<any>} promesa
 * @param {number} ms tiempo máximo en milisegundos
 * @param {Error} error con el que se rechaza al agotarse el tiempo
 * @returns {Promise<any>}
 */
export function conLimite(promesa, ms, error) {
  let reloj = null;
  const limite = new Promise((_, rechazar) => {
    reloj = setTimeout(() => rechazar(error), ms);
  });
  promesa.catch(() => {});
  return Promise.race([promesa, limite]).finally(() => clearTimeout(reloj));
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

/**
 * Decodifica la imagen por la vía más compatible del navegador.
 *
 * Cada vía tiene tiempo máximo: en el celular hay fotos (HEIC, o de muy alta
 * resolución) con las que `createImageBitmap` no responde nunca, y eso dejaba
 * el proceso colgado sin llegar siquiera al convertidor. Si no responde, se
 * cae a `<img>`, que además rechaza rápido las fotos que el navegador no sabe
 * leer (p. ej. HEIC) para pasar de inmediato al convertidor.
 *
 * @param {Blob} blob imagen a decodificar
 * @param {boolean} reducir pedirla ya a lo ancho de MAX_DIMENSION: sólo
 *   conviene en archivos grandes (casi seguro son fotos de cámara), evita
 *   decodificar 40 MP en el celular y no amplía las fotos pequeñas
 * @returns {Promise<CanvasImageSource>}
 */
async function decodificarNativo(blob, reducir = false, msBitmap = TIEMPO_DECODE_MS) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await conLimite(
        createImageBitmap(blob, reducir ? { resizeWidth: MAX_DIMENSION } : undefined),
        msBitmap,
        new Error('createImageBitmap no respondió'),
      );
      if (bitmap && bitmap.width > 0 && bitmap.height > 0) {
        return bitmap;
      }
      if (bitmap && typeof bitmap.close === 'function') bitmap.close();
    } catch (err) {
      if (err?.message === 'createImageBitmap no respondió') {
        console.warn('[foto] createImageBitmap no respondió en', msBitmap, 'ms: se usa <img>.');
      }
    }
  }
  return await conLimite(
    cargarConImage(blob),
    TIEMPO_DECODE_IMG_MS,
    new Error('No se pudo decodificar la imagen'),
  );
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
      // heic-to a veces rechaza sin motivo (p. ej. si el navegador bloquea su
      // worker): se normaliza para que la pantalla muestre un aviso concreto
      // en lugar de un error vacío.
      throw errPrincipal instanceof Error
        ? errPrincipal
        : new Error('el convertidor HEIC no pudo leer la foto');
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
  const porCallback = new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), 'image/jpeg', quality);
    } catch {
      resolve(null);
    }
  });
  // En algunos celulares toBlob no llama de vuelta: a los 10 s se cae al
  // camino sincrónico (toDataURL) para no dejar el proceso colgado.
  return conLimite(porCallback, 10000, null)
    .then((blob) => blob || dataUrlABlob(canvas.toDataURL('image/jpeg', quality)))
    .catch(() => dataUrlABlob(canvas.toDataURL('image/jpeg', quality)));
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
    fuente = await decodificarNativo(file, file.size > UMBRAL_JPEG_DIRECTO);
    return fuenteSinContenido(fuente);
  } catch {
    return false;
  } finally {
    if (fuente && typeof fuente.close === 'function') fuente.close();
  }
}
async function procesarArchivoAJPEG(file, heic = false) {
  if (!file) return file;

  const tipo = String(file.type || '').toLowerCase();
  const jpgPequenoSinProcesar =
    !heic &&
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

  return await procesarPorCanvas(file, heic);
}

/**
 * Decodifica, recorta a MAX_DIMENSION y devuelve un JPEG en memoria.
 *
 * Es el camino que siempre pasa por canvas: lo usan las fotos grandes, los
 * HEIC y también el respaldo cuando el navegador no puede leer los bytes del
 * archivo original (el celular revoca el permiso de la galería) pero sí
 * puede decodificarlo como imagen.
 *
 * @param {File|Blob} file
 * @param {boolean} heic
 * @returns {Promise<File>} JPEG listo para guardar
 */
async function procesarPorCanvas(file, heic = false) {
  let fuente = null;
  const grande = file.size > UMBRAL_JPEG_DIRECTO;

  if (heic) {
    try {
      // Poco tiempo en createImageBitmap: en celulares con HEIC puede quedarse
      // colgado para siempre y eso retrasaba toda la subida.
      fuente = await decodificarNativo(file, grande, TIEMPO_DECODE_HEIC_MS);
    } catch {
      // El convertidor corre con tiempo máximo: si el decodificador WASM se
      // cuelga, el operario recibe el aviso en lugar de una espera eterna.
      const jpegBlob = await conLimite(
        convertirHeicABlob(file),
        TIEMPO_CONVERSION_HEIC_MS,
        new ErrorFoto(MENSAJE_FOTO_HEIC_TARDIA),
      );
      fuente = await decodificarNativo(jpegBlob, jpegBlob.size > UMBRAL_JPEG_DIRECTO);
    }
  } else {
    // Se sabe que no es HEIC: reintentar con el convertidor HEIC sólo
    // descargaría megas de WASM para terminar fallando igual.
    fuente = await decodificarNativo(file, grande);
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
 * Copia la foto a memoria en cuanto entra a la app.
 *
 * En el celular, el archivo que entrega el selector de la galería puede
 * quedar ilegible poco después de elegirlo (el sistema revoca el permiso de
 * lectura del proveedor de contenido): si el proceso sigue usando ese
 * archivo, la lectura final falla con "The requested file could not be read".
 * Tras esta copia, todas las operaciones siguientes (decodificar, hashear,
 * comprimir, convertir a data URL) se hacen sobre bytes en memoria, que no
 * se pueden perder.
 *
 * Se reintenta una vez: el proveedor puede tardar un instante en entregar
 * el contenido recién elegido.
 *
 * @param {File|Blob} file
 * @returns {Promise<File>} copia en memoria con el mismo nombre y tipo
 */
async function copiaEnMemoria(file) {
  let ultimoError = null;
  for (let intento = 0; intento < 2; intento += 1) {
    try {
      const bytes = await file.arrayBuffer();
      if (bytes.byteLength > 0 || file.size === 0) {
        return new File([bytes], file.name || 'foto', {
          type: file.type,
          lastModified: file.lastModified || Date.now(),
        });
      }
      ultimoError = new Error('la foto llegó sin contenido');
    } catch (err) {
      ultimoError = err;
    }
    if (intento === 0) await new Promise((resolver) => setTimeout(resolver, 300));
  }
  throw ultimoError;
}

/**
 * Convierte cualquier imagen a JPEG listo para guardar, descartando las que
 * llegan sin contenido. Nunca debe quedar sin respuesta: el llamador muestra
 * el estado "Procesando…" mientras corre y, si el proceso no termina a tiempo,
 * el operario recibe un aviso claro en lugar de una tarjeta que se queda
 * "Procesando…" para siempre.
 *
 * @param {File|Blob} file imagen de origen
 * @returns {Promise<File|Blob>} JPEG (o el archivo original si ya es JPEG pequeño)
 */
export async function archivoAJPEG(file) {
  if (!file) return file;

  // Primer escudo: la galería entrega un archivo que el celular puede volver
  // ilegible en cualquier momento; se copia a memoria de inmediato y todo el
  // proceso trabaja sobre la copia.
  let origen;
  try {
    origen = await copiaEnMemoria(file);
  } catch (err) {
    // Ni al inicio se pudieron leer los bytes: se intenta re-codificar por
    // canvas (la decodificación de imagen usa otra vía y suele seguir
    // funcionando). Si tampoco, se avisa con claridad al operario.
    console.warn('[foto] no se pudieron leer los bytes de la galería; se re-codifica por canvas:', err);
    try {
      return await procesarPorCanvas(file, esArchivoHeic(file));
    } catch (errCanvas) {
      if (errCanvas instanceof ErrorFoto) throw errCanvas;
      throw new ErrorFoto(MENSAJE_FOTO_SIN_ACCESO);
    }
  }

  const heic = await esFotoHeic(origen);
  const mensajeTardia = heic
    ? MENSAJE_FOTO_HEIC_TARDIA
    : `La foto tardó demasiado en procesarse (${detalleFoto(origen)}). Prueba con otra imagen o vuelve a tomarla.`;
  return await conLimite(
    procesarArchivoAJPEG(origen, heic),
    heic ? TIEMPO_MAX_PROCESO_HEIC_MS : TIEMPO_MAX_PROCESO_MS,
    new ErrorFoto(mensajeTardia),
  );
}
