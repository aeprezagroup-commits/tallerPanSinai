import { auth, db, isFirebaseConfigured, firebaseConfig } from '../firebase/config';
import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInAnonymously,
  signOut,
  updatePassword,
  initializeAuth,
  inMemoryPersistence,
} from 'firebase/auth';
import { initializeApp, getApps } from 'firebase/app';
import { doc, updateDoc } from 'firebase/firestore';
import { registrarUidFirebase } from './usuariosService';

export const PASSWORD_MINIMA_AUTH = 6;

// Enmascara el correo para los avisos de consola: el detalle de diagnóstico
// se conserva, pero no queda el PII completo expuesto en logs (SOC 2 CC6.1 /
// ISO 27001 A.8.12 — manejo de información).
function emailEnmascarado(correo) {
  const texto = String(correo ?? '');
  const [base = '', dominio = ''] = texto.split('@');
  if (!dominio) return texto;
  const visible = base.slice(0, Math.min(2, base.length));
  return `${visible}${'*'.repeat(Math.max(base.length - visible.length, 1))}@${dominio}`;
}

let cola = Promise.resolve();
function enCola(tarea) {
  const resultado = cola.then(tarea, tarea);
  cola = resultado.then(() => undefined, () => undefined);
  return resultado;
}

export function emailDeSesion(usuario) {
  const propio = String(usuario?.email || '').trim().toLowerCase();
  if (propio) return propio;

  const base = String(usuario?.id || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${base || 'usuario'}@pansinai.com`;
}

// Vincula el documento del usuario con el uid de su cuenta segura. Si el
// documento todavía no está reindexado con id = uid (usuarios legados), las
// reglas rechazan la escritura y —lo importante— TODAS las demás escrituras
// del usuario quedan denegadas, porque el rol se lee con
// get(/usuarios/{request.auth.uid}). Ese fallo no puede quedarse en silencio:
// se avisa en consola y a la interfaz para que administración ejecute
// "Preparar accesos" (que reindexa id = uid).
export async function guardarUidUsuario(usuarioId, uid, emailAuth = '') {
  if (!db || !usuarioId || !uid) return false;
  try {
    const datos = { uid: String(uid) };
    if (emailAuth) datos.emailAuth = String(emailAuth);
    await updateDoc(doc(db, 'usuarios', String(usuarioId)), datos);
    registrarUidFirebase(String(usuarioId), String(uid), emailAuth);
    return true;
  } catch (e) {
    const codigo = e?.code || e?.message || e;
    const sinReindexar = String(usuarioId) !== String(uid);
    console.warn(
      '[auth] no se pudo guardar el uid:',
      codigo,
      sinReindexar
        ? `— el documento "${usuarioId}" aún no está reindexado con id = uid (${uid}); ` +
          'ejecuta "Preparar accesos" desde Administración para que este usuario pueda escribir.'
        : ''
    );
    avisarInterfaz(
      sinReindexar
        ? 'Tu usuario todavía no está vinculado a la cuenta segura: pide a administración ejecutar "Preparar accesos" (Administración → Personal), o tus cambios no se guardarán.'
        : 'No se pudo vincular tu cuenta segura con tu usuario. Contacta a administración.'
    );
    return false;
  }
}

// Aviso para la bandeja de toasts. No se puede usar useToast desde aquí
// (AuthProvider está fuera de ToastProvider), así que se publica un evento
// que ToastProvider traduce en un toast.
function avisarInterfaz(mensaje) {
  if (typeof window === 'undefined' || typeof CustomEvent === 'undefined') return;
  window.dispatchEvent(new CustomEvent('pan_sinai_auth_warning', { detail: mensaje }));
}

async function intentarSignIn(email, clave) {
  try {
    const cred = await signInWithEmailAndPassword(auth, email, clave);
    return { uid: cred.user.uid, email, origen: 'existente' };
  } catch (e) {
    const codigo = e?.code || '';
    if (codigo === 'auth/user-not-found' || codigo === 'auth/invalid-credential') {
      return null;
    }
    console.warn('[auth] no se pudo abrir sesión:', codigo || e?.message || e);
    return { uid: null, email, origen: 'sin-migrar', error: codigo || String(e?.message) };
  }
}

async function intentarCrear(email, clave) {
  try {
    const cred = await createUserWithEmailAndPassword(auth, email, clave);
    return { uid: cred.user.uid, email, origen: 'creada' };
  } catch (e) {
    const codigo = e?.code || '';
    if (codigo === 'auth/email-already-in-use') return 'ocupada';
    console.warn('[auth] no se pudo crear la cuenta:', codigo || e?.message || e);
    return { uid: null, email, origen: 'sin-migrar', error: codigo || String(e?.message) };
  }
}

export async function abrirSesionFirebase(usuario, password, { permitirCreacion = true } = {}) {
  if (!isFirebaseConfigured || !auth) {
    return { uid: null, email: '', origen: 'sin-firebase' };
  }

  const email = emailDeSesion(usuario);
  const clave = String(password ?? '');
  const emailVinculado = String(usuario?.emailAuth || '').trim().toLowerCase();

  if (clave.length < PASSWORD_MINIMA_AUTH) {
    if (!permitirCreacion) {
      return { uid: null, email, origen: 'sin-cuenta', error: 'auth/weak-password' };
    }
    console.warn(
      `[auth] ${emailEnmascarado(usuario?.nombre || email)}: la contraseña tiene ${clave.length} caracteres ` +
      `y Firebase Auth exige ${PASSWORD_MINIMA_AUTH}. La aplicación sigue abriendo la sesión ` +
      'normalmente; sube la contraseña en Administración → Personal para poder migrarla.'
    );
    return { uid: null, email, origen: 'sin-migrar', error: 'auth/weak-password' };
  }

  return enCola(async () => {
    // Sólo se prueba la identidad vinculada (emailAuth) cuando existe: es la
    // cuenta que el sistema creó o validó. Si además se probara el correo
    // principal, una cuenta antigua con la contraseña anterior seguiría
    // abriendo sesión después de un reinicio de contraseña.
    const candidatos = emailVinculado ? [emailVinculado] : [email];

    // 1) Sólo Firebase Auth decide si la contraseña es correcta.
    for (const emailIntento of candidatos) {
      const sesion = await intentarSignIn(emailIntento, clave);
      if (sesion) return sesion;
    }

    // 2) Si la cuenta ya fue dada de alta, aquí NO se crean cuentas:
    //    crearla con la contraseña digitada permitiría apropiarse de un usuario.
    if (!permitirCreacion) {
      return { uid: null, email, origen: 'sin-cuenta', error: 'auth/invalid-credential' };
    }

    // 3) Modo legado (usuario aún sin cuenta en Firebase Auth).
    for (const emailIntento of candidatos) {
      const creada = await intentarCrear(emailIntento, clave);
      if (creada !== 'ocupada') return creada;
    }

    return abrirSesionRespaldo(email, clave);
  });
}

// ---------------------------------------------------------------------------
// Altas de cuenta desde una app SECUNDARIA: así no se sustituye la sesión del
// administrador que está firmando el alta. La persistencia es en memoria para
// no tocar la sesión principal guardada en el navegador.
// ---------------------------------------------------------------------------
let authSecundaria = null;

function obtenerAuthSecundaria() {
  if (!isFirebaseConfigured || !firebaseConfig.apiKey) return null;
  if (authSecundaria) return authSecundaria;
  try {
    const existente = getApps().find((a) => a.name === 'pan-sinai-operaciones');
    const app2 = existente || initializeApp(firebaseConfig, 'pan-sinai-operaciones');
    authSecundaria = initializeAuth(app2, { persistence: inMemoryPersistence });
  } catch (e) {
    console.warn('[auth] no se pudo abrir la app secundaria:', e?.code || e?.message || e);
    return null;
  }
  return authSecundaria;
}

// Crea la cuenta de acceso de un usuario. Devuelve { uid, email } o { uid: null, error }.
export async function crearCuentaAuth(email, password) {
  const secundaria = obtenerAuthSecundaria();
  if (!secundaria) return { uid: null, email, error: 'sin-firebase' };
  try {
    const cred = await createUserWithEmailAndPassword(secundaria, String(email), String(password));
    return { uid: cred.user.uid, email: String(email) };
  } catch (e) {
    const codigo = e?.code || '';
    if (codigo === 'auth/email-already-in-use') return { uid: null, email, error: 'ocupada' };
    return { uid: null, email, error: codigo || String(e?.message) };
  }
}

// Crea (o reemplaza) la cuenta de un usuario: intenta su correo principal y,
// si está ocupado por una contraseña que ya no conocemos, usa un correo de
// respaldo (base-2, base-3, …) que queda guardado en emailAuth.
export async function crearCuentaParaUsuario(usuario, password) {
  const principal = emailDeSesion(usuario);
  const primerIntento = await crearCuentaAuth(principal, password);
  if (primerIntento.uid) return primerIntento;
  if (primerIntento.error !== 'ocupada') return primerIntento;

  const [base, dominio = 'pansinai.com'] = principal.split('@');
  for (let n = 2; n <= 9; n++) {
    const respaldo = `${base}-${n}@${dominio}`;
    const intento = await crearCuentaAuth(respaldo, password);
    if (intento.uid) return intento;
    if (intento.error !== 'ocupada') return intento;
  }
  return { uid: null, email: principal, error: 'auth/email-already-in-use' };
}

async function abrirSesionRespaldo(email, clave) {
  const [base, dominio = 'pansinai.com'] = String(email).split('@');
  for (let n = 2; n <= 5; n++) {
    const respaldo = `${base}-${n}@${dominio}`;
    try {
      const cred = await signInWithEmailAndPassword(auth, respaldo, clave);
      return { uid: cred.user.uid, email: respaldo, origen: 'existente' };
    } catch (e) {
      const codigo = e?.code || '';
      if (codigo !== 'auth/user-not-found' && codigo !== 'auth/invalid-credential') {
        console.warn('[auth] no se pudo abrir la sesión de respaldo:', codigo || e?.message || e);
        return { uid: null, email, origen: 'sin-migrar', error: codigo || String(e?.message) };
      }
    }
    try {
      const cred = await createUserWithEmailAndPassword(auth, respaldo, clave);
      console.warn(`[auth] ${emailEnmascarado(email)} conservaba una contraseña antigua; sesión abierta con ${emailEnmascarado(respaldo)}`);
      return { uid: cred.user.uid, email: respaldo, origen: 'creada' };
    } catch (e) {
      const codigo = e?.code || '';
      if (codigo !== 'auth/email-already-in-use') {
        console.warn('[auth] no se pudo crear la cuenta de respaldo:', codigo || e?.message || e);
        return { uid: null, email, origen: 'sin-migrar', error: codigo || String(e?.message) };
      }
    }
  }
  console.warn('[auth] las identidades de respaldo están ocupadas con otra contraseña:', emailEnmascarado(email));
  return { uid: null, email, origen: 'sin-migrar', error: 'auth/email-already-in-use' };
}

export function asegurarSesionAnonima() {
  if (!isFirebaseConfigured || !auth) return Promise.resolve(false);
  if (auth.currentUser) return Promise.resolve(true);
  return enCola(async () => {
    try {
      await auth.authStateReady();
    } catch {
    }
    if (auth.currentUser) return true;
    try {
      await signInAnonymously(auth);
      return true;
    } catch (e) {
      console.warn(
        '[auth] no se pudo abrir la sesión anónima (revisar Authentication → Método de acceso → Anónimo):',
        e?.code || e?.message || e
      );
      return false;
    }
  });
}

export function cerrarSesionFirebase() {
  if (!isFirebaseConfigured || !auth) return Promise.resolve();
  return enCola(async () => {
    try {
      await signOut(auth);
    } catch (e) {
      console.warn('[auth] no se pudo cerrar la sesión:', e?.code || e?.message || e);
    }
  });
}

export function sincronizarPasswordFirebase(nuevaPassword) {
  if (!isFirebaseConfigured || !auth) return Promise.resolve(false);
  const actual = auth.currentUser;
  if (!actual) return Promise.resolve(false);

  return enCola(async () => {
    try {
      await updatePassword(actual, String(nuevaPassword));
      return true;
    } catch (e) {
      console.warn('[auth] no se pudo sincronizar la contraseña:', e?.code || e?.message || e);
      return false;
    }
  });
}
