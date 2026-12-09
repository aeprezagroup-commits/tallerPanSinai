import { crearRepositorio } from '../firebase/repositorio';
import { isFirebaseConfigured } from '../firebase/config';
import { registrarBitacora, TIPOS_BITACORA } from './bitacoraService';
import { validarPassword, generarPasswordTemporal, hashPassword } from '../utils/passwords';
import { crearCuentaParaUsuario, emailDeSesion } from './authFirebase';

export const ROL_SUPER_ADMIN = 'superadmin';

export function esSuperAdmin(usuario) {
  return usuario?.rol === ROL_SUPER_ADMIN;
}

// Sin semilla de usuarios: la base real vive en Firestore y los accesos se
// crean desde Personal. Dejar aquí cuentas de demostración hacía que
// volvieran a aparecer si la colección quedaba vacía.
const USUARIOS_INICIALES = [];

const repoUsuarios = crearRepositorio({
  coleccion: 'usuarios',
  claveLocal: 'pan_sinai_usuarios_v1',
  semilla: USUARIOS_INICIALES,
  idDe: (u) => u.id,
  campoId: 'id',
  evento: 'pan_sinai_users_updated',
  nombre: 'usuarios',
  // El hash de la contraseña no se persiste en el navegador.
  camposSensibles: ['password'],
});

function migrarRoles(usuarios) {
  let cambio = false;
  usuarios.forEach((u) => {
    if (u.rol === 'recepcion') {
      u.rol = 'encargado';
      if (!u.email || u.email.includes('recepcion@')) u.email = 'encargada@pansinai.com';
      cambio = true;
    }
  });
  return { usuarios, cambio };
}

function migrarZonas(usuarios) {
  let cambio = false;
  usuarios.forEach((u) => {
    if (typeof u.departamento === 'undefined') { u.departamento = ''; cambio = true; }
    if (!Array.isArray(u.rutas)) { u.rutas = []; cambio = true; }
  });
  return { usuarios, cambio };
}

// Los nombres se guardan en MAYÚSCULAS: es como se ven en pantalla (la
// interfaz aplica text-transform) y así el usuario reconoce su nombre tal
// cual lo escribe al iniciar sesión. El login compara sin distinguir
// mayúsculas, por lo que cambiar el formato no afecta el acceso.
function migrarNombresMayusculas(usuarios) {
  let cambio = false;
  usuarios.forEach((u) => {
    const nombre = String(u.nombre || '');
    const enMayusculas = nombre.toUpperCase();
    if (nombre !== enMayusculas) {
      u.nombre = enMayusculas;
      cambio = true;
    }
  });
  return { usuarios, cambio };
}

export function zonaDelUsuario(usuario) {
  if (!usuario) return { departamento: '', rutas: [] };
  const rutas = Array.isArray(usuario.rutas) ? usuario.rutas.filter(Boolean) : [];
  return { departamento: usuario.departamento || '', rutas };
}

export function tieneZonaAsignada(usuario) {
  const { departamento, rutas } = zonaDelUsuario(usuario);
  return Boolean(departamento) || rutas.length > 0;
}

export function zonaTexto(usuario) {
  if (!usuario) return 'Sin zona';
  const { departamento, rutas } = zonaDelUsuario(usuario);
  if (rutas.length > 0) return `${rutas.length} ruta${rutas.length > 1 ? 's' : ''}`;
  if (departamento) return departamento;
  return 'Todo el taller';
}

export function obtenerUsuarios() {
  try {
    const datos = repoUsuarios.obtener();
    const r1 = migrarRoles(datos);
    const r2 = migrarZonas(r1.usuarios);
    const r3 = migrarNombresMayusculas(r2.usuarios);
    // Solo lectura: las migraciones de legado se aplican en memoria y se
    // persisten una sola vez al hidratar (hidratarUsuarios), no en cada
    // llamada, para evitar escrituras masivas en Firestore/localStorage.
    return r3.usuarios;
  } catch {
    return USUARIOS_INICIALES;
  }
}

export function guardarUsuarios(usuarios) {
  try {
    repoUsuarios.reemplazar(usuarios);
  } catch (e) {
    console.error('Error guardando usuarios', e);
  }
}

export function obtenerPersonalVisible() {
  return obtenerUsuarios().filter((u) => !esSuperAdmin(u));
}

export function registrarUidFirebase(id, uid, emailAuth = '') {
  const usuarios = obtenerUsuarios();
  const index = usuarios.findIndex(u => u.id === id);
  if (index === -1) return null;

  usuarios[index] = {
    ...usuarios[index],
    uid,
    ...(emailAuth ? { emailAuth } : {}),
  };
  guardarUsuarios(usuarios);
  return usuarios[index];
}

// Ejecuta las migraciones de legado una sola vez al iniciar la app y las
// persiste. Después, obtenerUsuarios() es solo lectura.
function aplicarMigracionesDeLegado() {
  try {
    const datos = repoUsuarios.obtener();
    const r1 = migrarRoles(datos);
    const r2 = migrarZonas(r1.usuarios);
    const r3 = migrarNombresMayusculas(r2.usuarios);
    if (r1.cambio || r2.cambio || r3.cambio) {
      guardarUsuarios(r3.usuarios);
      r3.usuarios.forEach((u) => repoUsuarios.persistirUno(u));
    }
  } catch (e) {
    console.warn('[usuarios] migración de legado fallida:', e);
  }
}

export function hidratarUsuarios() {
  return repoUsuarios.hidratar()
    .then((resultado) => {
      aplicarMigracionesDeLegado();
      return resultado;
    })
    .catch((e) => {
      console.warn('[usuarios] hidratación fallida:', e);
      aplicarMigracionesDeLegado();
      return { origen: 'local', total: obtenerUsuarios().length };
    });
}

export function esperarHidratacionUsuarios() {
  return repoUsuarios.esperarHidratacion();
}

export function obtenerMecanicosActivos() {
  const usuarios = obtenerUsuarios();
  return usuarios
    .filter(u => u.rol === 'mecanico' && u.activo !== false)
    .map(u => u.nombre);
}

export async function crearCuentaSoporte({ nombre = 'admin', password, por = '' } = {}) {
  const nombreNorm = String(nombre || '').trim().toUpperCase();
  if (nombreNorm.length < 3) {
    throw new Error('El nombre de la cuenta de soporte debe tener al menos 3 caracteres.');
  }

  const passNorm = String(password || '').trim();
  const errorPassword = validarPassword(passNorm);
  if (errorPassword) throw new Error(errorPassword);

  const usuarios = obtenerUsuarios();
  if (usuarios.some(esSuperAdmin)) {
    throw new Error('Ya existe la cuenta de soporte en el sistema.');
  }
  const duplicado = usuarios.some(u => String(u.nombre || '').trim().toLowerCase() === nombreNorm.toLowerCase());
  if (duplicado) {
    throw new Error(`Ya existe un usuario registrado con el nombre "${nombreNorm}".`);
  }

  const datos = {
    nombre: nombreNorm,
    rol: ROL_SUPER_ADMIN,
    cargo: 'Soporte y mantenimiento de la aplicación',
    telefono: '',
    departamento: '',
    rutas: [],
    activo: true,
    oculto: true,
    debeCambiarPassword: false,
    creadaEn: new Date().toISOString(),
    creadaPor: por || 'Consola de soporte',
  };

  let usuario;
  if (isFirebaseConfigured) {
    // La cuenta de acceso se crea en Firebase Auth y su uid se convierte en
    // el id del documento (así las reglas pueden leer el rol con get()).
    const cuenta = await crearCuentaParaUsuario({ id: 'user-soporte' }, passNorm);
    if (!cuenta.uid) {
      throw new Error(
        cuenta.error === 'ocupada'
          ? 'No se pudo crear la cuenta de soporte: el correo de acceso ya está en uso.'
          : `No se pudo crear la cuenta de acceso (${cuenta.error}). Intente de nuevo.`
      );
    }
    usuario = { id: cuenta.uid, uid: cuenta.uid, emailAuth: cuenta.email, ...datos };
    const guardado = await repoUsuarios.persistirUno(usuario);
    if (!guardado) {
      throw new Error('Firestore rechazó la cuenta de soporte: revisa las reglas (rol "superadmin") y vuelve a intentarlo.');
    }
  } else {
    usuario = { id: 'user-soporte', password: hashPassword(passNorm), ...datos };
  }

  const lista = obtenerUsuarios();
  lista.push(usuario);
  guardarUsuarios(lista);

  registrarBitacora({
    tipo: TIPOS_BITACORA.USUARIO,
    accion: 'crear',
    detalle: `Creó la cuenta de soporte "${usuario.nombre}" (superadmin)`,
    datos: { id: usuario.id, nombre: usuario.nombre, rol: usuario.rol },
  });
  return usuario;
}

export async function agregarUsuario(nuevoUsuario) {
  if (!nuevoUsuario) {
    throw new Error('No se proporcionaron datos para el usuario.');
  }

  const { password: passwordCruda, ...datosEntrada } = nuevoUsuario;
  // Se guarda en MAYÚSCULAS: es como se ve en pantalla y así el usuario
  // reconoce su nombre al iniciar sesión.
  const nombreNorm = (datosEntrada.nombre || '').trim().toUpperCase();
  if (!nombreNorm || nombreNorm.length < 3) {
    throw new Error('El nombre completo es obligatorio y debe tener al menos 3 caracteres.');
  }

  // Si no se indicó contraseña, se genera una aleatoria que sólo se muestra
  // una vez al administrador: nunca existe una contraseña compartida fija.
  const passwordSolicitada = String(passwordCruda || '').trim();
  const passwordGenerada = !passwordSolicitada;
  const passwordNorm = passwordSolicitada || generarPasswordTemporal();
  const errorPassword = validarPassword(passwordNorm);
  if (errorPassword) {
    throw new Error(errorPassword);
  }

  const rolValido = ['mecanico', 'encargado', 'admin'].includes(datosEntrada.rol)
    ? datosEntrada.rol
    : 'mecanico';

  const usuarios = obtenerUsuarios();

  const duplicado = usuarios.some(u => String(u.nombre || '').trim().toLowerCase() === nombreNorm.toLowerCase());
  if (duplicado) {
    throw new Error(`Ya existe un usuario registrado con el nombre "${nombreNorm}".`);
  }

  const idProvisional = 'user-' + Date.now().toString(36);

  // Con Firebase primero se crea la cuenta de acceso y su uid se convierte en
  // el id del documento; sin Firebase se conserva el hash local (modo offline).
  let cuenta = null;
  if (isFirebaseConfigured) {
    cuenta = await crearCuentaParaUsuario(
      { id: idProvisional, email: String(datosEntrada.email || '').trim() },
      passwordNorm
    );
    if (!cuenta.uid) {
      throw new Error(
        cuenta.error === 'ocupada'
          ? 'No se pudo crear la cuenta de acceso: el correo ya está en uso por otra cuenta.'
          : `No se pudo crear la cuenta de acceso (${cuenta.error}). Intente de nuevo.`
      );
    }
  }

  const usuario = {
    id: cuenta ? cuenta.uid : idProvisional,
    activo: true,
    ...datosEntrada,
    nombre: nombreNorm,
    debeCambiarPassword: true,
    rol: rolValido,
    cargo: (datosEntrada.cargo || '').trim(),
    telefono: (datosEntrada.telefono || '').trim(),
    departamento: (datosEntrada.departamento || '').trim(),
    rutas: Array.isArray(datosEntrada.rutas) ? datosEntrada.rutas : [],
    ...(cuenta
      ? { uid: cuenta.uid, emailAuth: cuenta.email }
      : { password: hashPassword(passwordNorm) }),
  };

  const guardado = await repoUsuarios.persistirUno(usuario);
  if (isFirebaseConfigured && !guardado) {
    throw new Error('Firestore rechazó el nuevo usuario. Verifique sus permisos e intente de nuevo.');
  }

  usuarios.push(usuario);
  guardarUsuarios(usuarios);
  registrarBitacora({
    tipo: TIPOS_BITACORA.USUARIO,
    accion: 'crear',
    detalle: `Creó el usuario "${usuario.nombre}" (${usuario.rol})`,
    datos: { id: usuario.id, nombre: usuario.nombre, rol: usuario.rol, cargo: usuario.cargo },
  });
  return { usuario, passwordTemporal: passwordGenerada ? passwordNorm : null };
}

export async function actualizarUsuario(id, datos) {
  const usuarios = obtenerUsuarios();
  const index = usuarios.findIndex(u => u.id === id);
  if (index === -1) return null;
  if (esSuperAdmin(usuarios[index])) {
    throw new Error('La cuenta de soporte no se puede editar desde Personal.');
  }

  const { password: passwordCruda, ...cambios } = datos;
  if (cambios.nombre !== undefined) {
    // Un documento local malformado (nombre null/no-string) no debe tumbar la
    // edición con un TypeError sin mensaje.
    const nombreNorm = String(cambios.nombre ?? '').trim().toUpperCase();
    if (!nombreNorm || nombreNorm.length < 3) {
      throw new Error('El nombre completo debe tener al menos 3 caracteres.');
    }
    const dup = usuarios.some(u => u.id !== id && String(u.nombre || '').trim().toLowerCase() === nombreNorm.toLowerCase());
    if (dup) {
      throw new Error(`Ya existe otro usuario con el nombre "${nombreNorm}".`);
    }
    cambios.nombre = nombreNorm;
  }

  const actual = usuarios[index];
  const passwordNueva = String(passwordCruda ?? '').trim();
  let registro = { ...actual, ...cambios };

  if (passwordNueva) {
    const errorPassword = validarPassword(passwordNueva);
    if (errorPassword) {
      throw new Error(errorPassword);
    }

    if (isFirebaseConfigured) {
      // Cambiar la contraseña es crear (o reemplazar) la cuenta de acceso en
      // Firebase Auth; el hash local ya no participa y el documento se
      // reindexa con el uid de la cuenta nueva.
      const cuenta = await crearCuentaParaUsuario(actual, passwordNueva);
      if (!cuenta.uid) {
        throw new Error(
          cuenta.error === 'ocupada'
            ? 'No se pudo crear la nueva cuenta de acceso: todas las identidades están en uso. Contacte con soporte.'
            : `No se pudo crear la nueva cuenta de acceso (${cuenta.error}). Intente de nuevo.`
        );
      }
      registro = {
        ...registro,
        id: cuenta.uid,
        uid: cuenta.uid,
        emailAuth: cuenta.email,
        debeCambiarPassword: false,
        passwordActualizadaEn: new Date().toISOString(),
      };
      delete registro.password;
    } else {
      registro = {
        ...registro,
        password: hashPassword(passwordNueva),
        debeCambiarPassword: false,
        passwordActualizadaEn: new Date().toISOString(),
      };
    }
  }

  const guardado = await repoUsuarios.persistirCambiandoId(registro, id);
  if (isFirebaseConfigured && !guardado) {
    throw new Error('Firestore rechazó los cambios del usuario. Intente de nuevo.');
  }

  usuarios[index] = registro;
  guardarUsuarios(usuarios);
  registrarBitacora({
    tipo: TIPOS_BITACORA.USUARIO,
    accion: 'editar',
    detalle: `Editó el usuario "${registro.nombre}"`,
    datos: { id: registro.id, campos: Object.keys(cambios) },
  });
  return registro;
}

export async function eliminarUsuario(id, motivo = '') {
  const previo = obtenerUsuarios().find((u) => u.id === id);
  if (esSuperAdmin(previo)) {
    throw new Error('La cuenta de soporte no se puede eliminar.');
  }
  // El borrado en Firestore se confirma ANTES de tocar el espejo local: si las
  // reglas lo rechazan, el usuario no desaparecía de la pantalla sólo para
  // volver aparecer al recargar la página.
  const borrado = await repoUsuarios.borrarUno(id);
  if (isFirebaseConfigured && !borrado) {
    throw new Error('Firestore rechazó el borrado del usuario. Verifique sus permisos e intente de nuevo.');
  }
  const usuarios = obtenerUsuarios().filter(u => u.id !== id);
  guardarUsuarios(usuarios);
  registrarBitacora({
    tipo: TIPOS_BITACORA.USUARIO,
    accion: 'eliminar',
    detalle: `Eliminó el usuario "${previo?.nombre || id}"${motivo ? `. Justificación: ${motivo}` : ''}`,
    datos: { id, nombre: previo?.nombre || '', rol: previo?.rol || '', motivo: motivo || '' },
  });
}

export async function alternarEstadoUsuario(id) {
  const usuarios = obtenerUsuarios();
  const index = usuarios.findIndex(u => u.id === id);
  if (index === -1) return null;

  const actual = usuarios[index];
  if (esSuperAdmin(actual)) {
    throw new Error('La cuenta de soporte no se puede inactivar.');
  }

  // Primero se persiste el cambio y sólo después se refleja en pantalla: el
  // resultado de `persistirUno` se verificaba antes de ignorarse, por lo que
  // un rechazo de reglas dejaba la cuenta activa en un equipo e inactiva en
  // otro, sin ningún aviso.
  const actualizado = { ...actual, activo: !actual.activo };
  const guardado = await repoUsuarios.persistirUno(actualizado);
  if (isFirebaseConfigured && !guardado) {
    throw new Error('Firestore rechazó el cambio de estado. Verifique sus permisos e intente de nuevo.');
  }

  usuarios[index] = actualizado;
  guardarUsuarios(usuarios);
  registrarBitacora({
    tipo: TIPOS_BITACORA.USUARIO,
    accion: actualizado.activo ? 'activar' : 'inactivar',
    detalle: `${actualizado.activo ? 'Activó' : 'Inactivó'} a "${actualizado.nombre}"`,
    datos: { id, nombre: actualizado.nombre, activo: actualizado.activo },
  });
  return actualizado;
}

export async function reiniciarPassword(id, { por = '' } = {}) {
  const usuarios = obtenerUsuarios();
  const index = usuarios.findIndex(u => u.id === id);
  if (index === -1) {
    throw new Error('No se encontró el usuario que se quiere reiniciar.');
  }
  if (esSuperAdmin(usuarios[index])) {
    throw new Error('La cuenta de soporte no permite reiniciar la contraseña.');
  }

  const actual = usuarios[index];
  const temporal = generarPasswordTemporal();

  const cambios = {
    debeCambiarPassword: true,
    passwordActualizadaEn: new Date().toISOString(),
    passwordReiniciadaPor: por || 'Administración',
  };

  let cuenta = null;
  if (isFirebaseConfigured) {
    // Se crea una cuenta de acceso con la contraseña temporal (respetando el
    // correo principal y los respaldos) y el documento se reindexa con su uid.
    cuenta = await crearCuentaParaUsuario(actual, temporal);
    if (!cuenta.uid) {
      throw new Error(
        cuenta.error === 'ocupada'
          ? 'No se pudo generar la cuenta de acceso: todas las identidades están en uso. Contacte con soporte.'
          : `No se pudo generar la cuenta de acceso (${cuenta.error}). Intente de nuevo.`
      );
    }
    cambios.uid = cuenta.uid;
    cambios.emailAuth = cuenta.email;
  } else {
    cambios.password = hashPassword(temporal);
  }

  const registro = { ...actual, ...cambios };
  if (cuenta) {
    registro.id = cuenta.uid;
    delete registro.password;
  }

  const guardado = await repoUsuarios.persistirCambiandoId(registro, id);
  if (isFirebaseConfigured && !guardado) {
    throw new Error('Firestore rechazó el reinicio de contraseña. Intente de nuevo.');
  }

  usuarios[index] = registro;
  guardarUsuarios(usuarios);

  registrarBitacora({
    tipo: TIPOS_BITACORA.USUARIO,
    accion: 'reiniciar-password',
    detalle: `Reinició la contraseña de "${registro.nombre}" y le exigió cambiarla al ingresar`,
    datos: {
      id: registro.id,
      nombre: registro.nombre,
      rol: registro.rol,
      por: por || 'Administración',
      debeCambiarPassword: true,
    },
  });

  return { temporal, usuario: registro };
}

export async function cambiarPassword(id, nuevaPassword) {
  const passwordNorm = String(nuevaPassword ?? '').trim();
  const errorPassword = validarPassword(passwordNorm);
  if (errorPassword) {
    throw new Error(errorPassword);
  }

  const usuarios = obtenerUsuarios();
  const index = usuarios.findIndex(u => u.id === id);
  if (index === -1) {
    throw new Error('No se encontró el usuario para cambiar la contraseña.');
  }

  const registro = {
    ...usuarios[index],
    debeCambiarPassword: false,
    passwordActualizadaEn: new Date().toISOString(),
  };
  if (isFirebaseConfigured) {
    // La contraseña vive sólo en Firebase Auth (ya se sincronizó antes de
    // llegar aquí); el hash legado se elimina del documento.
    delete registro.password;
  } else {
    registro.password = hashPassword(passwordNorm);
  }

  const guardado = await repoUsuarios.persistirUno(registro);
  if (isFirebaseConfigured && !guardado) {
    throw new Error('Firestore rechazó el cambio de contraseña. Intente de nuevo.');
  }

  usuarios[index] = registro;
  guardarUsuarios(usuarios);

  registrarBitacora({
    tipo: TIPOS_BITACORA.USUARIO,
    accion: 'cambiar-password',
    detalle: `Cambió su contraseña de acceso`,
    datos: { id: registro.id, nombre: registro.nombre, rol: registro.rol },
  });

  return registro;
}

// ---------------------------------------------------------------------------
// PREPARAR ACCESOS — migración a cuentas de Firebase Auth
// ---------------------------------------------------------------------------
// Para cada usuario:
//   1) si aún no tiene cuenta de acceso, se crea con una contraseña temporal
//      única (nunca compartida);
//   2) si no tiene correo de acceso documentado, se registra el que usó su
//      cuenta (el id antiguo como correo);
//   3) el documento se reindexa con id = uid, que es como las reglas de rol
//      leerán el usuario con get(/usuarios/{uid});
//   4) se elimina el campo password: la contraseña sólo vive en Firebase Auth.
// Es idempotente: puede ejecutarse de nuevo sin efectos adversos.
export async function prepararAccesos({ por = '' } = {}) {
  if (!isFirebaseConfigured) {
    throw new Error('Esta herramienta sólo funciona con Firebase configurado.');
  }

  // Nunca se migra con datos locales: primero se confirma que Firestore
  // responde y que ésta es la fuente vigente.
  const hidratacion = await hidratarUsuarios();
  if (!hidratacion || ['local', 'error', 'local-modificado'].includes(hidratacion.origen)) {
    throw new Error(
      'No se pudieron leer los usuarios desde Firestore; no se hará ningún cambio con datos locales.'
    );
  }

  const usuarios = obtenerUsuarios();
  const resultados = [];
  const listaFinal = [];

  for (const u of usuarios) {
    const registro = { ...u };
    const idViejo = registro.id;
    let password = '';

    try {
      if (!registro.uid) {
        password = generarPasswordTemporal();
        const cuenta = await crearCuentaParaUsuario(registro, password);
        if (!cuenta.uid) {
          throw new Error(`no se pudo crear la cuenta (${cuenta.error})`);
        }
        registro.uid = cuenta.uid;
        registro.emailAuth = cuenta.email;
        registro.debeCambiarPassword = true;
      } else if (!registro.emailAuth && !registro.email) {
        // Su cuenta se creó con el id antiguo como correo de acceso.
        registro.emailAuth = emailDeSesion({ id: idViejo });
      }

      registro.id = registro.uid;
      delete registro.password;

      const guardado = await repoUsuarios.persistirCambiandoId(registro, idViejo);
      if (!guardado) {
        throw new Error('Firestore rechazó el registro');
      }

      listaFinal.push(registro);
      resultados.push({
        nombre: registro.nombre,
        rol: registro.rol,
        estado: password ? 'cuenta-creada' : 'reindexado',
        password,
      });
    } catch (e) {
      // Se conserva el usuario tal cual para poder reintentar después.
      listaFinal.push(u);
      resultados.push({
        nombre: registro.nombre,
        rol: registro.rol,
        estado: 'error',
        password: '',
        detalle: e?.message || String(e),
      });
    }
  }

  guardarUsuarios(listaFinal);

  const creadas = resultados.filter((r) => r.estado === 'cuenta-creada').length;
  const errores = resultados.filter((r) => r.estado === 'error').length;
  registrarBitacora({
    tipo: TIPOS_BITACORA.USUARIO,
    accion: 'preparar-accesos',
    detalle: `Preparó ${resultados.length} acceso(s): ${creadas} cuenta(s) creada(s), ${errores} error(es)`,
    datos: { total: resultados.length, creadas, errores, por: por || 'Administración' },
  });

  return resultados;
}
