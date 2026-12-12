// ============================================================================
// PRUEBA DE RESTAURACIÓN DEL RESPALDO (brecha B-03)
// ----------------------------------------------------------------------------
// Demuestra que el respaldo no sólo "existe", sino que es RESTAURABLE:
//
//   1. Reconstruye en memoria los documentos de Firestore a partir de los
//      archivos de fotos/ (data URL = cabecera + base64, igual que los guarda
//      la aplicación).
//   2. Valida cada archivo: firma binaria según su extensión, ida y vuelta
//      base64 sin pérdida y tamaño del documento por debajo del límite de
//      Firestore (1 MB) y del presupuesto de la app (850 KB).
//   3. Comprueba el recuento contra .respaldo-manifiesto.json.
//
// Con --comparar (y las credenciales de respaldo en el entorno, disponibles
// en GitHub Actions) además hace la comparación BIDIRECCIONAL contra los
// documentos vivos de Firestore:
//
//   - foto viva que NO está en el respaldo  → error (dato sin respaldar)
//   - foto respaldada distinta de la viva   → error (corrupción)
//   - URL http legada en Firestore          → aviso (no respaldable, B-03.3)
//
// Sale con código 1 si hay errores, para que el workflow falle antes de
// commitear un respaldo que no se podría restaurar.
// ============================================================================

import fs from 'node:fs/promises';
import path from 'node:path';

const PROYECTO = process.env.FIREBASE_PROJECT_ID || 'tallerpansinaisv';
const API_KEY =
  process.env.FIREBASE_API_KEY || 'AIzaSyCkbvLBhkgt1XYt_UQQH_FRubxNHPOhvd4';

const DIR_FOTOS = path.resolve(process.cwd(), 'fotos');
const MANIFIESTO = path.resolve(process.cwd(), '.respaldo-manifiesto.json');

const LADOS = ['frontal', 'lateralIzquierdo', 'lateralDerecho', 'trasera'];
const LIMITE_FIRESTORE = 1_000_000;   // límite duro de documento en Firestore
const PRESUPUESTO_APP = 850 * 1024;   // PRESUPUESTO_DOC_FOTOS de la aplicación

const MIME = {
  webp: 'image/webp',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
};

const comparar = process.argv.includes('--comparar');
const errores = [];
const avisos = [];
const error = (m) => errores.push(m);
const aviso = (m) => avisos.push(m);

function anotar(nivel, titulo, mensaje) {
  if (process.env.GITHUB_ACTIONS !== 'true') return;
  const limpio = String(mensaje).replace(/[\r\n]+/g, ' ').slice(0, 3000);
  console.log(`::${nivel} title=${titulo}::${limpio}`);
}

// Firma binaria esperada por extensión (evita aceptar un archivo corrupto
// que simplemente "se abre igual").
function firmaValida(ext, buf) {
  if (buf.length < 12) return false;
  switch (ext) {
    case 'webp':
      return buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
    case 'jpg':
    case 'jpeg':
      return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    case 'png':
      return buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case 'gif':
      return buf.toString('ascii', 0, 4) === 'GIF8';
    default:
      return false;
  }
}

async function listarArchivos(dir, base = dir) {
  const salida = [];
  let entradas = [];
  try {
    entradas = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return salida;
  }
  for (const e of entradas) {
    const completa = path.join(dir, e.name);
    if (e.isDirectory()) salida.push(...(await listarArchivos(completa, base)));
    else salida.push(path.relative(base, completa).split(path.sep).join('/'));
  }
  return salida;
}

// data URL exactamente como la escribe la aplicación.
function aDataURL(ext, bytes) {
  const mime = MIME[String(ext).toLowerCase()];
  if (!mime) return null;
  return `data:${mime};base64,${bytes.toString('base64')}`;
}

// ---------------------------------------------------------------------------
// 1. Reconstrucción y validación local (siempre)
// ---------------------------------------------------------------------------
const t0 = Date.now();

const rutas = await listarArchivos(DIR_FOTOS);
if (rutas.length === 0) {
  anotar('error', 'Restauración NO verificada', 'No hay archivos en fotos/: el respaldo está vacío o no se descargó.');
  console.error('❌ No hay archivos en fotos/: nada que verificar.');
  process.exit(1);
}

const vehiculos = new Map(); // placa -> { lado -> { ext, bytes } }
const ordenes = new Map();   // id   -> [ { campo, lado, indice, ext, bytes } ]
let bytesTotales = 0;

for (const rel of rutas) {
  const archivo = path.join(DIR_FOTOS, rel);
  const bytes = await fs.readFile(archivo);
  const ext = path.extname(rel).slice(1).toLowerCase();
  const nombre = path.basename(rel, path.extname(rel));
  const partes = rel.split('/');
  bytesTotales += bytes.length;

  if (bytes.length === 0) { error(`${rel}: archivo vacío`); continue; }
  if (!firmaValida(ext, bytes)) { error(`${rel}: la firma binaria no corresponde a .${ext}`); continue; }

  // Ida y vuelta base64 sin pérdida: es el camino que recorre un dato al
  // restaurarse (archivo → data URL → Firestore → app).
  const idaVuelta = Buffer.from(bytes.toString('base64'), 'base64');
  if (!idaVuelta.equals(bytes)) { error(`${rel}: el base64 no es reversible (corrupción)`); continue; }

  if (partes[0] === 'vehiculos' && partes.length === 3) {
    const [, placa, archivoNombre] = partes;
    const lado = path.basename(archivoNombre, path.extname(archivoNombre));
    if (!LADOS.includes(lado)) { aviso(`${rel}: lado "${lado}" fuera de los esperados`); continue; }
    if (!vehiculos.has(placa)) vehiculos.set(placa, new Map());
    vehiculos.get(placa).set(lado, { ext, bytes });
  } else if (partes[0] === 'ordenes' && partes.length === 3) {
    const [, id] = partes;
    if (!ordenes.has(id)) ordenes.set(id, []);
    const m = nombre.match(/^(ingreso|salida)-(\d{2}|.*)$/);
    ordenes.get(id).push({ campo: nombre, ext, bytes, etiqueta: m ? `${m[1]}-${m[2]}` : nombre });
  } else {
    aviso(`${rel}: ruta fuera del esquema esperado`);
  }
}

// Documento reconstruido de cada vehículo y su tamaño.
let docMasGrande = 0;
const documentos = new Map();
for (const [placa, lados] of vehiculos) {
  const doc = { placa };
  for (const [lado, { ext, bytes }] of lados) {
    const url = aDataURL(ext, bytes);
    if (!url) { error(`vehiculos/${placa}/${lado}: extensión sin MIME conocido`); continue; }
    doc[lado] = url;
  }
  const tamano = Buffer.byteLength(JSON.stringify(doc));
  docMasGrande = Math.max(docMasGrande, tamano);
  if (tamano > LIMITE_FIRESTORE) {
    error(`vehiculos/${placa}: el documento reconstruido tiene ${tamano} bytes (> 1 MB de Firestore)`);
  } else if (tamano > PRESUPUESTO_APP) {
    aviso(`vehiculos/${placa}: ${tamano} bytes superan el presupuesto de 850 KB de la app (aún cabe en Firestore)`);
  }
  documentos.set(placa, doc);
}

// Recuento contra el manifiesto versionado.
let man = null;
try {
  man = JSON.parse(await fs.readFile(MANIFIESTO, 'utf8'));
  if (man.fotos !== rutas.length) {
    error(`El manifiesto dice ${man.fotos} fotos pero hay ${rutas.length} archivos en fotos/`);
  }
} catch (e) {
  error(`No se pudo leer .respaldo-manifiesto.json: ${e.message}`);
}

// ---------------------------------------------------------------------------
// 2. Comparación bidireccional con Firestore vivo (sólo con --comparar)
// ---------------------------------------------------------------------------
let verificadosVivos = 0;
let urlLegadas = 0;

if (comparar) {
  const email = (process.env.FIREBASE_AUTH_EMAIL || '').trim();
  const password = (process.env.FIREBASE_AUTH_PASSWORD || '').trim();
  if (!email || !password) {
    error('Faltan FIREBASE_AUTH_EMAIL / FIREBASE_AUTH_PASSWORD para comparar con Firestore.');
  } else {
    const resAuth = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${API_KEY}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, returnSecureToken: true }),
      }
    );
    if (!resAuth.ok) {
      error(`Firebase Auth respondió ${resAuth.status} al abrir la sesión de verificación: ${await resAuth.text()}`);
    } else {
      const { idToken } = await resAuth.json();

      const decodificar = (v) => {
        if (v === null || v === undefined) return null;
        if ('stringValue' in v) return v.stringValue;
        if ('mapValue' in v) {
          const salida = {};
          for (const [k, x] of Object.entries(v.mapValue.fields || {})) salida[k] = decodificar(x);
          return salida;
        }
        if ('arrayValue' in v) return (v.arrayValue.values || []).map(decodificar);
        if ('integerValue' in v) return Number(v.integerValue);
        if ('booleanValue' in v) return v.booleanValue;
        if ('nullValue' in v) return null;
        return null;
      };

      const listarVivos = async (coleccion) => {
        const base =
          `https://firestore.googleapis.com/v1/projects/${PROYECTO}` +
          `/databases/(default)/documents/${coleccion}`;
        const docs = [];
        let pageToken = '';
        do {
          const url = `${base}?pageSize=300${pageToken ? `&pageToken=${pageToken}` : ''}&key=${API_KEY}`;
          const r = await fetch(url, { headers: { Authorization: `Bearer ${idToken}` } });
          if (!r.ok) throw new Error(`Firestore respondió ${r.status} al leer "${coleccion}"`);
          const cuerpo = await r.json();
          for (const d of cuerpo.documents || []) {
            const campos = {};
            for (const [k, v] of Object.entries(d.fields || {})) campos[k] = decodificar(v);
            docs.push({ id: d.name.split('/').pop(), campos });
          }
          pageToken = cuerpo.nextPageToken || '';
        } while (pageToken);
        return docs;
      };

      // --- Vehículos: ida y vuelta completo ---
      const vivos = await listarVivos('vehiculos_fotos_base');
      const vistos = new Set();
      for (const { id, campos } of vivos) {
        vistos.add(id);
        for (const lado of LADOS) {
          const valor = campos[lado];
          if (!valor) continue;
          if (String(valor).startsWith('http')) {
            urlLegadas++;
            aviso(`${id}/${lado}: URL http legada en Firestore, no respaldable (B-03.3)`);
            continue;
          }
          const reconstruido = documentos.get(id)?.[lado];
          if (!reconstruido) {
            error(`${id}/${lado}: la foto está en Firestore pero NO en el respaldo`);
            continue;
          }
          if (reconstruido !== valor) {
            error(`${id}/${lado}: el respaldo difiere del documento vivo (byte a byte)`);
            continue;
          }
          verificadosVivos++;
        }
      }
      for (const [placa, doc] of documentos) {
        if (!vistos.has(placa)) error(`vehiculos/${placa}: está en el respaldo pero ya no existe en Firestore`);
        for (const lado of LADOS) {
          if (doc[lado] && !vivos.find((v) => v.id === placa)?.campos?.[lado]) {
            error(`${placa}/${lado}: respaldado pero vacío en Firestore`);
          }
        }
      }

      // --- Órdenes: sólo se comparan las fotos (el resto del documento no se respalda) ---
      const ordenesVivas = await listarVivos('ordenes_trabajo');
      for (const { id, campos } of ordenesVivas) {
        const enRespaldo = ordenes.get(id) || [];
        const candidatas = [];
        const lados = campos.fotosLados || {};
        for (const lado of LADOS) if (lados[lado]) candidatas.push({ clave: `ingreso-${lado}`, valor: lados[lado] });
        ['fotosIngreso', 'fotosSalida'].forEach((campo) => {
          (Array.isArray(campos[campo]) ? campos[campo] : []).forEach((v, i) => {
            if (v) candidatas.push({ clave: `${campo === 'fotosIngreso' ? 'ingreso' : 'salida'}-${String(i + 1).padStart(2, '0')}`, valor: v });
          });
        });
        for (const { clave, valor } of candidatas) {
          if (String(valor).startsWith('http')) { urlLegadas++; continue; }
          const encontrado = enRespaldo.find((f) => f.etiqueta === clave);
          if (!encontrado) { error(`ordenes/${id}/${clave}: la foto está en Firestore pero NO en el respaldo`); continue; }
          if (aDataURL(encontrado.ext, encontrado.bytes) !== valor) {
            error(`ordenes/${id}/${clave}: el respaldo difiere del documento vivo`);
          }
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 3. Informe
// ---------------------------------------------------------------------------
const ms = Date.now() - t0;
const MB = (n) => `${(n / 1048576).toFixed(2)} MB`;

console.log('──────────────────────────────────────────────');
console.log('🧪 Prueba de restauración (B-03)');
console.log(`   Archivos verificados:  ${rutas.length}`);
console.log(`   Vehículos reconstr.:   ${vehiculos.size}`);
console.log(`   Órdenes con fotos:     ${ordenes.size}`);
console.log(`   Peso total:            ${MB(bytesTotales)}`);
console.log(`   Doc. más grande:       ${docMasGrande} bytes (límite 1 000 000)`);
console.log(`   Recuento vs manifiesto:${man ? ` ${man.fotos} declaradas / ${rutas.length} reales` : ' no disponible'}`);
if (comparar) {
  console.log(`   Fotos vivas cotejadas: ${verificadosVivos}`);
  console.log(`   URLs http legadas:     ${urlLegadas}`);
}
console.log(`   Duración:              ${ms} ms`);
console.log('──────────────────────────────────────────────');

if (avisos.length) {
  console.log(`\n⚠️  Avisos (${avisos.length}):`);
  avisos.slice(0, 10).forEach((a) => console.log(`   - ${a}`));
}

if (errores.length) {
  console.log(`\n❌ Errores (${errores.length}):`);
  errores.slice(0, 20).forEach((e) => console.log(`   - ${e}`));
  anotar('error', 'Restauración NO verificada', `${errores.length} errores. ${errores[0]}`);
  process.exit(1);
}

anotar(
  'notice',
  'Restauración verificada',
  `${rutas.length} fotos reconstruidas en ${vehiculos.size} documentos; ` +
    (comparar ? `${verificadosVivos} fotos vivas coinciden byte a byte; ` : '') +
    `doc. más grande ${docMasGrande} bytes; verificación en ${ms} ms.`
);
console.log('\n✅ El respaldo es restaurable: documentos reconstruidos, íntegros y dentro de los límites.');
