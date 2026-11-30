const CLAVE_INTENTOS = 'pan_sinai_login_intentos';
const MAX_FALLOS = 5;
const BLOQUEO_MS = 15 * 60 * 1000;

function leer() {
  try {
    const crudo = localStorage.getItem(CLAVE_INTENTOS);
    if (!crudo) return { fallos: 0, bloqueadoHasta: 0 };
    const datos = JSON.parse(crudo);
    return {
      fallos: Number(datos?.fallos) || 0,
      bloqueadoHasta: Number(datos?.bloqueadoHasta) || 0,
    };
  } catch {
    return { fallos: 0, bloqueadoHasta: 0 };
  }
}

function guardar(datos) {
  try {
    localStorage.setItem(CLAVE_INTENTOS, JSON.stringify(datos));
  } catch {
    // Sin almacenamiento: se omite el bloqueo local.
  }
}

// Devuelve null si se puede intentar, o el mensaje de bloqueo restante.
export function verificarBloqueoLogin() {
  const { bloqueadoHasta } = leer();
  if (!bloqueadoHasta || Date.now() >= bloqueadoHasta) return null;
  const minutos = Math.max(1, Math.ceil((bloqueadoHasta - Date.now()) / 60000));
  return `Demasiados intentos fallidos. La sesión se podrá intentar de nuevo en ${minutos} minuto${minutos > 1 ? 's' : ''}.`;
}

export function registrarFalloLogin() {
  const { fallos, bloqueadoHasta } = leer();
  if (bloqueadoHasta && Date.now() < bloqueadoHasta) return verificarBloqueoLogin();
  const total = fallos + 1;
  if (total >= MAX_FALLOS) {
    guardar({ fallos: 0, bloqueadoHasta: Date.now() + BLOQUEO_MS });
    return verificarBloqueoLogin();
  }
  guardar({ fallos: total, bloqueadoHasta: 0 });
  const restantes = MAX_FALLOS - total;
  return `Usuario o contraseña incorrectos. Quedan ${restantes} intento${restantes > 1 ? 's' : ''} antes de bloquear el acceso por 15 minutos.`;
}

export function limpiarIntentosLogin() {
  try {
    localStorage.removeItem(CLAVE_INTENTOS);
  } catch {
    // Nada que limpiar.
  }
}
