const CLAVE_ACTIVIDAD = 'pan_sinai_ultima_actividad';

let ultimaEscritura = 0;

export function leerUltimaActividad() {
  try {
    const valor = Number(localStorage.getItem(CLAVE_ACTIVIDAD));
    return Number.isFinite(valor) && valor > 0 ? valor : null;
  } catch {
    return null;
  }
}

export function marcarActividad() {
  const ahora = Date.now();
  if (ahora - ultimaEscritura < 5000) return;
  ultimaEscritura = ahora;
  try {
    localStorage.setItem(CLAVE_ACTIVIDAD, String(ahora));
  } catch {
    // Sin almacenamiento disponible: el cierre por temporizadores en memoria sigue operando.
  }
}

export function borrarActividad() {
  ultimaEscritura = 0;
  try {
    localStorage.removeItem(CLAVE_ACTIVIDAD);
  } catch {
    // Nada que limpiar.
  }
}
