import { useState, useEffect } from 'react';
import { auth, isFirebaseConfigured } from '../firebase/config';
import {
  obtenerUsuarios,
  hidratarUsuarios,
  esperarHidratacionUsuarios,
  cambiarPassword,
} from '../services/usuariosService';
import { hidratarVehiculos, esperarHidratacionVehiculos } from '../services/vehiculosService';
import { verificarPasswordAlmacenada } from '../utils/passwords';
import { cargarCatalogos } from '../services/catalogosService';
import { registrarBitacora, TIPOS_BITACORA } from '../services/bitacoraService';
import { contarSesion } from '../services/metricasService';
import { marcarActividad, borrarActividad } from '../utils/actividadSesion';
import {
  verificarBloqueoLogin,
  registrarFalloLogin,
  limpiarIntentosLogin,
} from '../utils/intentosLogin';
import {
  abrirSesionFirebase,
  cerrarSesionFirebase,
  asegurarSesionAnonima,
  guardarUidUsuario,
  sincronizarPasswordFirebase,
  emailDeSesion,
} from '../services/authFirebase';
import { AuthContext } from './AuthContext';

function sinPassword(usuario) {
  if (!usuario) return usuario;
  const { password: _password, ...resto } = usuario;
  return resto;
}

// Identificador de acceso (el nombre tal como aparece en la credencial) y
// correo: se comparan tolerando lo razonable —mayúsculas, acentos, espacios
// repetidos y espacios al inicio/final— para que quien escribe "jose perez"
// o "JOSÉ  PEREZ" abra la misma sesión que "JOSÉ PEREZ". El separador
// intermedio se conserva: el nombre completo sigue siendo obligatorio.
function normalizarIdentificador(valor) {
  return String(valor ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function leerSesionLocal() {
  try {
    const crudo = localStorage.getItem('pan_sinai_auth_user');
    if (!crudo) return null;
    const guardado = JSON.parse(crudo);
    return guardado && guardado.id ? guardado : null;
  } catch {
    return null;
  }
}

function paraMostrar(usuario) {
  if (!usuario) return null;
  return sinPassword(usuario.rol === 'recepcion' ? { ...usuario, rol: 'encargado' } : usuario);
}

function PantallaCarga() {
  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#111827',
        color: '#e5e7eb',
        fontFamily: 'system-ui, sans-serif',
        fontSize: 14,
        letterSpacing: '0.14em',
      }}
    >
      CARGANDO…
    </div>
  );
}

export function AuthProvider({ children }) {
  const [currentUser, setCurrentUser] = useState(() => paraMostrar(leerSesionLocal()));

  const [loading, setLoading] = useState(false);

  const [authListo, setAuthListo] = useState(() =>
    Boolean(leerSesionLocal()) || !isFirebaseConfigured || !auth
  );

  const [catalogos, setCatalogos] = useState(null);

  useEffect(() => {
    try {
      if (currentUser) {
        localStorage.setItem('pan_sinai_auth_user', JSON.stringify(currentUser));
      } else {
        localStorage.removeItem('pan_sinai_auth_user');
      }
    } catch (e) {
      console.warn('No se pudo persistir la sesión local:', e);
    }
  }, [currentUser]);

  useEffect(() => {
    const sincronizarDesdeStorage = () => {
      const local = paraMostrar(leerSesionLocal());
      setCurrentUser((prev) => {
        if (!prev && !local) return prev;
        if (prev && local && prev.id === local.id && prev.rol === local.rol && prev.uid === local.uid) {
          return prev;
        }
        return local;
      });
    };

    const alCambiarStorage = (e) => {
      if (e.key && e.key !== 'pan_sinai_auth_user') return;
      sincronizarDesdeStorage();
    };

    const alMostrarPagina = (e) => {
      if (e.persisted) sincronizarDesdeStorage();
    };

    const alVisible = () => {
      if (document.visibilityState === 'visible') sincronizarDesdeStorage();
    };

    window.addEventListener('storage', alCambiarStorage);
    window.addEventListener('pageshow', alMostrarPagina);
    document.addEventListener('visibilitychange', alVisible);
    return () => {
      window.removeEventListener('storage', alCambiarStorage);
      window.removeEventListener('pageshow', alMostrarPagina);
      document.removeEventListener('visibilitychange', alVisible);
    };
  }, []);

  useEffect(() => {
    const refrescarSesion = () => {
      const usuarios = obtenerUsuarios();
      setCurrentUser((prev) => {
        if (!prev) return prev;
        // Se busca por id y también por uid: tras reindexar usuarios, el id
        // puede cambiar mientras la sesión sigue siendo la misma cuenta.
        const actualizado = usuarios.find((u) => u.id === prev.id)
          || (prev.uid ? usuarios.find((u) => u.uid === prev.uid) : null);
        return actualizado ? paraMostrar(actualizado) : null;
      });
    };
    window.addEventListener('pan_sinai_users_updated', refrescarSesion);
    return () => window.removeEventListener('pan_sinai_users_updated', refrescarSesion);
  }, []);

  useEffect(() => {
    let vivo = true;

    const arrancar = async () => {
      try {
        if (isFirebaseConfigured && auth) {
          const sesionFirebase = await new Promise((resolve) => {
            let unsub = () => {};
            let resuelto = false;
            // El timeout de 5 s se limpia al resolver; si no, quedaba
            // un timer colgado durante toda la sesión.
            let reloj = null;
            const fin = (u) => {
              if (resuelto) return;
              resuelto = true;
              clearTimeout(reloj);
              unsub();
              resolve(u);
            };
            unsub = auth.onAuthStateChanged(fin);
            reloj = setTimeout(() => fin(auth.currentUser), 5000);
          });
          if (!vivo) return;

          if (!sesionFirebase) {
            await asegurarSesionAnonima();
          }
        }

        await Promise.allSettled([
          hidratarUsuarios(),
          hidratarVehiculos(),
          cargarCatalogos()
            .then((r) => vivo && setCatalogos(r))
            .catch((e) => console.warn('[arranque] catálogos:', e?.message || e)),
        ]);
        if (!vivo) return;

        if (isFirebaseConfigured && auth) {
          const sesionActual = auth.currentUser;
          if (sesionActual && !sesionActual.isAnonymous) {
            const usuarios = obtenerUsuarios();
            const guardado = leerSesionLocal();
            const porUid = usuarios.find((u) => u.uid === sesionActual.uid);
            const coincideLocal = guardado && guardado.uid === sesionActual.uid ? guardado : null;
            const candidato = porUid || (usuarios.length === 0 ? coincideLocal : null);
            if (candidato && candidato.activo !== false) {
              setCurrentUser(paraMostrar(candidato));
            } else {
              await cerrarSesionFirebase();
              if (vivo) setCurrentUser(null);
            }
          } else {
            // Firebase no restauró la sesión (persistencia bloqueada,
            // navegador privado, offline largo). Si la sesión local sigue
            // coherente con el catálogo de usuarios se conserva; sólo se
            // limpia si no hay nada válido que mantener.
            const guardado = leerSesionLocal();
            const usuarios = obtenerUsuarios();
            const local = guardado
              ? (usuarios.find((u) => u.id === guardado.id)
                || (guardado.uid ? usuarios.find((u) => u.uid === guardado.uid) : null)
                || (usuarios.length === 0 ? guardado : null))
              : null;
            if (local && local.activo !== false) {
              if (vivo) setCurrentUser(paraMostrar(local));
            } else {
              setCurrentUser(null);
            }
          }
        }
      } catch (e) {
        console.warn('[arranque] no se pudo completar la sesión:', e?.message || e);
      } finally {
        if (vivo) setAuthListo(true);
      }
    };

    const seguridad = setTimeout(() => vivo && setAuthListo(true), 8000);
    arrancar().finally(() => clearTimeout(seguridad));
    return () => {
      vivo = false;
      clearTimeout(seguridad);
    };
  }, []);

  const login = async (identificador, password) => {
    setLoading(true);
    try {
      const bloqueo = verificarBloqueoLogin();
      if (bloqueo) throw new Error(bloqueo);

      await esperarHidratacionUsuarios();
      await esperarHidratacionVehiculos();

      const usuarios = obtenerUsuarios();
      const valor = normalizarIdentificador(identificador);
      const user = usuarios.find(u => {
        const coincideNombre = u.nombre && normalizarIdentificador(u.nombre) === valor;
        const coincideCorreo = u.email && normalizarIdentificador(u.email) === valor;
        return coincideNombre || coincideCorreo;
      });

      if (!user) {
        throw new Error(registrarFalloLogin() || 'Usuario o contraseña incorrectos.');
      }
      if (user.activo === false) {
        throw new Error('Este usuario se encuentra inactivo. Contacte al Administrador.');
      }

      const clave = String(password ?? '');
      const cuentaPreparada = Boolean(user.uid);
      let sesion;

      if (!isFirebaseConfigured) {
        // Modo local (sin Firebase): la única verificación posible es la del equipo.
        if (!verificarPasswordAlmacenada(clave, user.password)) {
          throw new Error(registrarFalloLogin() || 'Usuario o contraseña incorrectos.');
        }
        sesion = { uid: null, email: '', origen: 'sin-firebase' };
      } else if (cuentaPreparada) {
        // Cuenta ya dada de alta: sólo Firebase Auth valida la contraseña.
        // Nunca se crea una cuenta aquí con lo que el usuario escriba.
        sesion = await abrirSesionFirebase(user, clave, { permitirCreacion: false });
        if (!sesion.uid) {
          throw new Error(registrarFalloLogin() || 'Usuario o contraseña incorrectos.');
        }
      } else {
        // Puente legado: usuario sin cuenta en Firebase Auth. Se valida contra
        // el hash local y se crea la cuenta; desaparece al preparar los accesos.
        if (user.password == null) {
          // Sin hash local Y sin cuenta segura no hay nada que validar: antes
          // devolvía "Usuario o contraseña incorrectos" sin salida posible.
          throw new Error(
            'Este usuario quedó sin contraseña local ni cuenta segura. ' +
            'Pide a administración ejecutar "Preparar accesos" o reiniciar tu contraseña desde Personal.'
          );
        }
        if (!verificarPasswordAlmacenada(clave, user.password)) {
          throw new Error(registrarFalloLogin() || 'Usuario o contraseña incorrectos.');
        }
        sesion = await abrirSesionFirebase(user, clave, { permitirCreacion: true });
        if (!sesion.uid) {
          throw new Error(
            sesion.error === 'auth/weak-password'
              ? 'La contraseña necesita 6 caracteres o más para abrir la sesión segura. Reiníciela desde Personal.'
              : 'No se pudo abrir la sesión segura. Contacte con soporte para restablecer la contraseña.'
          );
        }
      }

      const usuarioActivo = sinPassword(sesion.uid ? { ...user, uid: sesion.uid } : user);
      const emailPrincipal = emailDeSesion(user);
      const emailUsado = sesion.email && sesion.email !== emailPrincipal ? sesion.email : '';
      if (sesion.uid && (sesion.uid !== user.uid || emailUsado !== (user.emailAuth || ''))) {
        await guardarUidUsuario(user.id, sesion.uid, emailUsado);
      }

      setCurrentUser(usuarioActivo);
      limpiarIntentosLogin();
      marcarActividad();
      contarSesion();
      registrarBitacora({
        tipo: TIPOS_BITACORA.SESION,
        accion: 'login',
        detalle: `${user.nombre} inició sesión (${user.rol})`,
        datos: { id: user.id, nombre: user.nombre, rol: user.rol, auth: sesion.origen, emailAuth: sesion.email },
        quien: { usuario: user.nombre, rol: user.rol, id: user.id },
      });
      return usuarioActivo;
    } finally {
      setLoading(false);
    }
  };

  const actualizarPasswordPropia = async (nuevaPassword) => {
    if (!currentUser) throw new Error('No hay una sesión activa.');
    // 1) Primero la cuenta segura en Firebase Auth: si falla (p. ej.
    //    auth/requires-recent-login) no se modifica nada y se puede reintentar.
    if (isFirebaseConfigured) {
      const sincronizada = await sincronizarPasswordFirebase(nuevaPassword);
      if (!sincronizada) {
        throw new Error(
          'No se pudo actualizar la contraseña segura. Cierre sesión, vuelva a entrar y repita el cambio.'
        );
      }
    }
    // 2) Luego los indicadores en Firestore (fin de cambio obligatorio, fecha).
    const actualizado = await cambiarPassword(currentUser.id, nuevaPassword);
    setCurrentUser(paraMostrar(actualizado));
    return sinPassword(actualizado);
  };

  const logout = async () => {
    if (currentUser) {
      registrarBitacora({
        tipo: TIPOS_BITACORA.SESION,
        accion: 'logout',
        detalle: `${currentUser.nombre} cerró sesión`,
        datos: { id: currentUser.id, nombre: currentUser.nombre, rol: currentUser.rol },
        quien: { usuario: currentUser.nombre, rol: currentUser.rol, id: currentUser.id },
      });
      setCurrentUser(null);
      await new Promise((r) => setTimeout(r, 400));
    }
    try {
      localStorage.removeItem('pan_sinai_auth_user');
    } catch {
    }
    await cerrarSesionFirebase();
    await asegurarSesionAnonima();
    borrarActividad();
    setCurrentUser(null);
  };

  const isSuperAdmin = currentUser?.rol === 'superadmin';
  const isAdmin = currentUser?.rol === 'admin' || isSuperAdmin;
  const isEncargado = currentUser?.rol === 'encargado';
  const isMecanico = currentUser?.rol === 'mecanico';

  return (
    <AuthContext.Provider value={{
      currentUser,
      authListo,
      login,
      logout,
      actualizarPasswordPropia,
      isAdmin,
      isEncargado,
      isMecanico,
      isSuperAdmin,
      catalogos,
      loading
    }}>
      {authListo ? children : <PantallaCarga />}
    </AuthContext.Provider>
  );
}
