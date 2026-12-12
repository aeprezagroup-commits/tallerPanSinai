import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const PROYECTO = process.env.FIREBASE_PROJECT_ID || 'tallerpansinaisv';
const API_KEY =
  process.env.FIREBASE_API_KEY || 'AIzaSyCkbvLBhkgt1XYt_UQQH_FRubxNHPOhvd4';
const ORIGEN = (process.env.RESPALDO_ORIGEN || 'firestore').toLowerCase();

const DESTINO = path.resolve(process.cwd(), 'fotos');
const MANIFIESTO_JSON = path.resolve(process.cwd(), '.respaldo-manifiesto.json');
const MANIFIESTO_CSV = path.resolve(process.cwd(), 'MANIFIESTO.csv');

const LADOS = ['frontal', 'lateralIzquierdo', 'lateralDerecho', 'trasera'];
const COLECCION_BASE = 'vehiculos_fotos_base';
const COLECCION_ORDENES = 'ordenes_trabajo';

let tokenRespaldo = null;
async function obtenerTokenRespaldo() {
  if (tokenRespaldo) return tokenRespaldo;
  // trim(): al pegar secretos es fácil arrastrar un espacio o salto de línea
  // final, que Firebase rechaza como INVALID_LOGIN_CREDENTIALS.
  const email = (process.env.FIREBASE_AUTH_EMAIL || '').trim();
  const password = (process.env.FIREBASE_AUTH_PASSWORD || '').trim();

  // Desde la Fase 2 las reglas exigen request.auth, así que SIN credenciales
  // la lectura siempre devuelve 403. Antes se devolvía null en silencio y el
  // error real aparecía como "Firestore respondió 403", que apuntaba a las
  // reglas y no a la causa: faltaban los secretos.
  if (!email || !password) {
    throw new Error(
      'Faltan credenciales de respaldo: define los secretos de GitHub ' +
        'FIREBASE_AUTH_EMAIL y FIREBASE_AUTH_PASSWORD (Settings → Secrets and ' +
        'variables → Actions). Sin ellos Firestore responde 403 porque las ' +
        'reglas exigen sesión autenticada.'
    );
  }

  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${API_KEY}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    }
  );
  if (!res.ok) {
    const cuerpo = await res.text();
    const pista = cuerpo.includes('INVALID_LOGIN_CREDENTIALS')
      ? '\nPista: el par correo/contraseña no lo valida Firebase. Comprueba que (1) la cuenta exista en ' +
        'Authentication → Users con email/password habilitado (no sólo Google), (2) el secreto no tenga ' +
        'espacios ni saltos de línea, y (3) la cuenta sea la de tallerpansinaisv.'
      : '';
    throw new Error(
      `Firebase Auth respondió ${res.status} al abrir la sesión de respaldo: ${cuerpo}${pista}`
    );
  }
  const cuerpo = await res.json();
  tokenRespaldo = cuerpo.idToken;
  return tokenRespaldo;
}

function decodificarValor(v) {
  if (v === null || v === undefined) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return v.timestampValue;
  if ('referenceValue' in v) return v.referenceValue;
  if ('bytesValue' in v) return Buffer.from(v.bytesValue, 'base64');
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(decodificarValor);
  if ('mapValue' in v) return decodificarCampos(v.mapValue.fields || {});
  return null;
}

function decodificarCampos(fields) {
  const salida = {};
  for (const [clave, valor] of Object.entries(fields || {})) {
    salida[clave] = decodificarValor(valor);
  }
  return salida;
}

async function listarDocumentos(coleccion) {
  const base =
    `https://firestore.googleapis.com/v1/projects/${PROYECTO}` +
    `/databases/(default)/documents/${coleccion}`;
  const documentos = [];
  let pageToken = '';

  do {
    const url = `${base}?pageSize=300${pageToken ? `&pageToken=${pageToken}` : ''}&key=${API_KEY}`;
    const token = await obtenerTokenRespaldo();
    const res = await fetch(
      url,
      token ? { headers: { Authorization: `Bearer ${token}` } } : undefined
    );
    if (!res.ok) {
      throw new Error(`Firestore respondió ${res.status} al leer "${coleccion}": ${await res.text()}`);
    }
    const cuerpo = await res.json();
    for (const doc of cuerpo.documents || []) {
      documentos.push({
        id: doc.name.split('/').pop(),
        campos: decodificarCampos(doc.fields),
      });
    }
    pageToken = cuerpo.nextPageToken || '';
  } while (pageToken);

  return documentos;
}

function aArchivo(valor) {
  if (typeof valor !== 'string' || !valor) return null;

  if (valor.startsWith('data:')) {
    const corte = valor.indexOf(',');
    const cabecera = valor.slice(5, corte);
    const mime = cabecera.split(';')[0] || 'image/webp';
    const ext =
      mime === 'image/jpeg' ? 'jpg' :
      mime === 'image/png' ? 'png' :
      mime === 'image/gif' ? 'gif' :
      mime.split('/')[1] || 'webp';
    try {
      return { ext, datos: Buffer.from(valor.slice(corte + 1), 'base64') };
    } catch {
      return null;
    }
  }

  if (valor.startsWith('http')) {
    return { url: valor };
  }
  return null;
}

async function recolectarFirestore() {
  const archivos = new Map();
  const pendientes = [];
  const stats = { vehiculos: 0, ordenes: 0, fotos: 0, bytes: 0 };

  const agregar = (rutaRel, archivo) => {
    if (!archivo || !archivo.datos) return;
    archivos.set(rutaRel, archivo.datos);
    stats.fotos += 1;
    stats.bytes += archivo.datos.length;
  };

  const vehiculos = await listarDocumentos(COLECCION_BASE);
  stats.vehiculos = vehiculos.length;
  for (const { id, campos } of vehiculos) {
    for (const lado of LADOS) {
      const archivo = aArchivo(campos[lado]);
      if (!archivo) continue;
      if (archivo.url) { pendientes.push(`${id}/${lado}: ${archivo.url}`); continue; }
      agregar(`vehiculos/${id}/${lado}.${archivo.ext}`, archivo);
    }
  }

  const ordenes = await listarDocumentos(COLECCION_ORDENES);
  stats.ordenes = ordenes.length;
  for (const { id, campos } of ordenes) {
    const base = campos.fotosLados || {};
    for (const lado of LADOS) {
      const archivo = aArchivo(base[lado]);
      if (!archivo) continue;
      if (archivo.url) { pendientes.push(`${id}/base-${lado}: ${archivo.url}`); continue; }
      agregar(`ordenes/${id}/ingreso-${lado}.${archivo.ext}`, archivo);
    }
    for (const campo of ['fotosIngreso', 'fotosSalida']) {
      const lista = Array.isArray(campos[campo]) ? campos[campo] : [];
      lista.forEach((valor, i) => {
        const archivo = aArchivo(valor);
        if (!archivo) return;
        if (archivo.url) { pendientes.push(`${id}/${campo}[${i}]: ${archivo.url}`); return; }
        const prefijo = campo === 'fotosIngreso' ? 'ingreso' : 'salida';
        agregar(`ordenes/${id}/${prefijo}-${String(i + 1).padStart(2, '0')}.${archivo.ext}`, archivo);
      });
    }
  }

  return { archivos, pendientes, stats };
}

async function recolectarStorage() {
  let Storage;
  try {
    ({ Storage } = await import('@google-cloud/storage'));
  } catch {
    console.error('❌ Falta @google-cloud/storage. Ejecuta: npm i -D @google-cloud/storage');
    process.exit(1);
  }

  const bucketName =
    process.env.FIREBASE_STORAGE_BUCKET || `${PROYECTO}.firebasestorage.app`;
  const opciones = { projectId: PROYECTO };
  const json = process.env.FIREBASE_STORAGE_SA_JSON;
  if (json) {
    const tmp = path.join(process.cwd(), `.sa-${Date.now()}.json`);
    await fs.writeFile(tmp, json.trim(), 'utf8');
    opciones.keyFile = tmp;
    process.on('exit', () => fs.rm(tmp, { force: true }).catch(() => {}));
  } else if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    opciones.keyFile = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  } else {
    console.error('❌ Falta FIREBASE_STORAGE_SA_JSON para leer Storage.');
    process.exit(1);
  }

  const bucket = new Storage(opciones).bucket(bucketName);
  const [archivosBucket] = await bucket.getFiles({ autoPagute: true, autoPaginate: true });
  const archivos = new Map();
  let bytes = 0;

  for (const archivo of archivosBucket) {
    const peso = Number(archivo.metadata.size || 0);
    if (peso > 100 * 1024 * 1024) continue;
    try {
      const [datos] = await archivo.download();
      archivos.set(archivo.name, datos);
      bytes += datos.length;
    } catch (err) {
      console.error(`   ⚠️ No se pudo descargar ${archivo.name}: ${err.message}`);
    }
  }

  return {
    archivos,
    pendientes: [],
    stats: { vehiculos: 0, ordenes: 0, fotos: archivos.size, bytes },
  };
}

async function escribirEspejo(archivos, stats) {
  await fs.rm(DESTINO, { recursive: true, force: true });
  await fs.mkdir(DESTINO, { recursive: true });

  const filas = ['ruta;campo;bytes;sha256'];

  for (const [rutaRel, datos] of archivos) {
    const destino = path.join(DESTINO, rutaRel);
    await fs.mkdir(path.dirname(destino), { recursive: true });
    await fs.writeFile(destino, datos);
    const hash = crypto.createHash('sha256').update(datos).digest('hex').slice(0, 16);
    filas.push(`"fotos/${rutaRel}";${datos.length};${hash}`);
  }

  await fs.writeFile(MANIFIESTO_CSV, filas.join('\n'), 'utf8');
  await fs.writeFile(
    MANIFIESTO_JSON,
    JSON.stringify({ origen: ORIGEN, generadoEn: new Date().toISOString(), ...stats }, null, 2),
    'utf8'
  );

  return { total: archivos.size };
}

console.log(`\n🔎 Respaldo desde ${ORIGEN} (proyecto ${PROYECTO})...\n`);

const { archivos, pendientes, stats } =
  ORIGEN === 'storage' ? await recolectarStorage() : await recolectarFirestore();

const { total } = await escribirEspejo(archivos, stats);

const MB = (n) => `${(n / 1048576).toFixed(2)} MB`;
console.log('──────────────────────────────────────────────');
console.log('📦 Respaldo listo para commit');
console.log(`   Origen:            ${ORIGEN}`);
console.log(`   Vehículos:         ${stats.vehiculos}`);
console.log(`   Órdenes:           ${stats.ordenes}`);
console.log(`   Archivos de foto:  ${total}`);
console.log(`   Peso total:        ${MB(stats.bytes)}`);
if (pendientes.length) {
  console.log(`   ⚠️ URLs legadas sin descargar: ${pendientes.length}`);
  pendientes.slice(0, 10).forEach((p) => console.log(`      - ${p}`));
}
console.log('──────────────────────────────────────────────\n');

if (total === 0) {
  console.log('⚠️ No hay fotos que respaldar (¿Firestore está vacío?).');
}

// En Actions los resultados quedan como anotaciones públicas: el log completo
// sólo es visible para admins, y el recuento de pendientes (defecto 3 de B-03)
// era invisible desde fuera.
if (process.env.GITHUB_ACTIONS === 'true') {
  console.log(
    `::notice title=Respaldo descargado::vehiculos=${stats.vehiculos} ordenes=${stats.ordenes} fotos=${total} bytes=${stats.bytes}`
  );
  if (pendientes.length) {
    // Sólo documento/lado, sin la URL: no se publican direcciones de almacenamiento.
    const detalle = pendientes
      .slice(0, 8)
      .map((p) => p.split(':')[0])
      .join(' | ');
    console.log(
      `::warning title=URLs legadas sin descargar::${pendientes.length} fotos siguen como URL http en Firestore y no entran al respaldo (B-03.3): ${detalle}`
    );
  }
}
