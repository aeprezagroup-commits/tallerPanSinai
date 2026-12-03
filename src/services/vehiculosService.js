import { normalizarPlaca } from '../utils/placas';
import { validarVIN } from '../utils/formato';
import { crearRepositorio } from '../firebase/repositorio';
import { registrarBitacora, TIPOS_BITACORA } from './bitacoraService';

export const DEPARTAMENTOS_EL_SALVADOR = [
  'San Salvador',
  'La Libertad',
  'Santa Ana',
  'San Miguel',
  'Sonsonate',
  'Usulután',
  'Ahuachapán',
  'La Paz',
  'Chalatenango',
  'Cuscatlán',
  'Morazán',
  'San Vicente',
  'Cabañas',
  'La Unión'
];

export const RUTAS_PREDETERMINADAS = [
  'Ruta 01 - San Salvador Centro & Escalerón',
  'Ruta 02 - Soyapango / Ilopango / San Martín',
  'Ruta 03 - Santa Tecla / Antiguo Cuscatlán / Lourdes',
  'Ruta 04 - Occidente 1: Santa Ana Centro / Chalchuapa',
  'Ruta 05 - Occidente 2: Sonsonate / Acajutla',
  'Ruta 06 - Oriente 1: San Miguel / Usulután',
  'Ruta 07 - Oriente 2: La Unión / San Alejo',
  'Ruta 08 - Paracentral: Zacatecoluca / La Paz',
  'Ruta 09 - Norte: Chalatenango / Aguilares',
  'Ruta 10 - Troncal del Norte / Apopa / Nejapa',
  'Ruta 11 - Mayorista Nocturna Pan & Harinas',
  'Ruta 12 - Cojutepeque / San Vicente'
];

export const ANIOS_VEHICULO = (() => {
  const tope = new Date().getFullYear();
  const lista = [];
  for (let anio = tope; anio >= 1970; anio--) lista.push(String(anio));
  return lista;
})();

export function opcionesCatalogo(catalogo, valorHeredado) {
  const valor = String(valorHeredado ?? '').trim();
  if (valor && !catalogo.includes(valor)) return [valor, ...catalogo];
  return catalogo;
}

export const RUTAS_POR_DEPARTAMENTO = {
  'San Salvador': [
    'Ruta 01 - San Salvador Centro & Escalerón',
    'Ruta 02 - Soyapango / Ilopango / San Martín',
    'Ruta 10 - Troncal del Norte / Apopa / Nejapa',
    'Ruta 11 - Mayorista Nocturna Pan & Harinas'
  ],
  'La Libertad': [
    'Ruta 03 - Santa Tecla / Antiguo Cuscatlán / Lourdes'
  ],
  'Santa Ana': [
    'Ruta 04 - Occidente 1: Santa Ana Centro / Chalchuapa'
  ],
  'Sonsonate': [
    'Ruta 05 - Occidente 2: Sonsonate / Acajutla'
  ],
  'Ahuachapán': [
    'Ruta 04 - Occidente 1: Santa Ana Centro / Chalchuapa'
  ],
  'San Miguel': [
    'Ruta 06 - Oriente 1: San Miguel / Usulután'
  ],
  'Usulután': [
    'Ruta 06 - Oriente 1: San Miguel / Usulután'
  ],
  'La Unión': [
    'Ruta 07 - Oriente 2: La Unión / San Alejo'
  ],
  'Morazán': [
    'Ruta 06 - Oriente 1: San Miguel / Usulután'
  ],
  'La Paz': [
    'Ruta 08 - Paracentral: Zacatecoluca / La Paz'
  ],
  'Chalatenango': [
    'Ruta 09 - Norte: Chalatenango / Aguilares'
  ],
  'Cuscatlán': [
    'Ruta 12 - Cojutepeque / San Vicente'
  ],
  'San Vicente': [
    'Ruta 12 - Cojutepeque / San Vicente'
  ],
  'Cabañas': [
    'Ruta 12 - Cojutepeque / San Vicente'
  ]
};

export function obtenerRutasPorDepartamento(depto) {
  if (!depto) return RUTAS_PREDETERMINADAS;
  return RUTAS_POR_DEPARTAMENTO[depto] || RUTAS_PREDETERMINADAS;
}

function reemplazar(destino, nuevos) {
  destino.length = 0;
  destino.push(...nuevos);
}

export function aplicarRutas(predeterminadas, porDepartamento) {
  const lista = (Array.isArray(predeterminadas) ? predeterminadas : [])
    .map(r => String(r || '').trim())
    .filter(Boolean);
  if (lista.length) reemplazar(RUTAS_PREDETERMINADAS, lista);

  if (porDepartamento && typeof porDepartamento === 'object') {
    Object.keys(RUTAS_POR_DEPARTAMENTO).forEach(k => delete RUTAS_POR_DEPARTAMENTO[k]);
    DEPARTAMENTOS_EL_SALVADOR.forEach(d => { RUTAS_POR_DEPARTAMENTO[d] = []; });
    Object.entries(porDepartamento).forEach(([depto, rutas]) => {
      const limpias = (Array.isArray(rutas) ? rutas : [])
        .map(r => String(r || '').trim())
        .filter(Boolean);
      RUTAS_POR_DEPARTAMENTO[depto] = limpias;
    });
  }
}

export function obtenerEditorRutas() {
  return {
    predeterminadas: [...RUTAS_PREDETERMINADAS],
    porDepartamento: JSON.parse(JSON.stringify(RUTAS_POR_DEPARTAMENTO)),
  };
}

const FLOTA_INICIAL = [
  {
    placa: 'P345892',
    marca: 'Toyota',
    modelo: 'Hilux D-4D 4x4',
    numMotor: '2KD-7891234',
    anio: '2021',
    tipo: 'Pickup Supervisión',
    conductorHabitual: 'Mauricio Rivas',
    departamento: 'San Miguel',
    ruta: 'Ruta 06 - Oriente 1: San Miguel / Usulután',
    observaciones: 'Unidad asignada a supervisión de rutas oriente'
  },
  {
    placa: 'C812034',
    marca: 'Hyundai',
    modelo: 'HD65 Camión Furgón',
    numMotor: 'D4GA-456789',
    anio: '2020',
    tipo: 'Camión de Reparto Pan',
    conductorHabitual: 'José Guardado',
    departamento: 'San Salvador',
    ruta: 'Ruta 01 - San Salvador Centro & Escalerón',
    observaciones: 'Ruta San Salvador Centro - Capacidad 3.5 Ton'
  },
  {
    placa: 'P194553',
    marca: 'Nissan',
    modelo: 'Frontier NP300 Diésel',
    numMotor: 'YD25-110293',
    anio: '2022',
    tipo: 'Pickup Taller Móvil',
    conductorHabitual: 'Elena Salazar',
    departamento: 'La Libertad',
    ruta: 'Ruta 03 - Santa Tecla / Antiguo Cuscatlán / Lourdes',
    observaciones: 'Vehículo de asistencia en carretera'
  },
  {
    placa: 'C992140',
    marca: 'Isuzu',
    modelo: 'NPR 75L Turbo Intercooler',
    numMotor: '4HK1-903125',
    anio: '2019',
    tipo: 'Camión de Distribución Departamental',
    conductorHabitual: 'Samuel Mendoza',
    departamento: 'Santa Ana',
    ruta: 'Ruta 04 - Occidente 1: Santa Ana Centro / Chalchuapa',
    observaciones: 'Ruta Occidente - Santa Ana / Sonsonate'
  },
  {
    placa: 'C556712',
    marca: 'Kia',
    modelo: 'K2700 Doble Rodaje',
    numMotor: 'J2-984321',
    anio: '2023',
    tipo: 'Panel Reparto Rápido',
    conductorHabitual: 'Nelson Lemus',
    departamento: 'San Salvador',
    ruta: 'Ruta 02 - Soyapango / Ilopango / San Martín',
    observaciones: 'Ruta Soyapango / Ilopango'
  },
  {
    placa: 'C672109',
    marca: 'Hino',
    modelo: 'Dutro 300 Serie 616',
    numMotor: 'N04C-55678',
    anio: '2021',
    tipo: 'Camión Furgón Aislado',
    conductorHabitual: 'David Monge',
    departamento: 'Sonsonate',
    ruta: 'Ruta 05 - Occidente 2: Sonsonate / Acajutla',
    observaciones: 'Transporte de materia prima y harina'
  }
];

const repoVehiculos = crearRepositorio({
  coleccion: 'vehiculos_catalogo',
  claveLocal: 'pan_sinai_flota_vehiculos_v2',
  semilla: FLOTA_INICIAL,
  idDe: (v) => v.placa,
  campoId: 'placa',
  evento: 'pan_sinai_vehicles_updated',
  nombre: 'vehiculos',
});

export function centroCostoPorDepartamento(departamento) {
  if (!departamento) return '';
  return String(departamento)
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
}

export function obtenerFlotaVehiculos() {
  try {
    return repoVehiculos.obtener();
  } catch {
    return FLOTA_INICIAL;
  }
}

export function obtenerConductores() {
  const flota = obtenerFlotaVehiculos();
  const vistos = new Set();
  const lista = [];
  flota.forEach(v => {
    const nombre = (v.conductorHabitual || '').trim();
    if (nombre && !vistos.has(nombre.toLowerCase())) {
      vistos.add(nombre.toLowerCase());
      lista.push(nombre);
    }
  });
  return lista.sort((a, b) => a.localeCompare(b));
}

export function guardarFlotaVehiculos(flota) {
  try {
    repoVehiculos.reemplazar(flota);
  } catch (e) {
    console.error('Error guardando catálogo de vehículos', e);
  }
}

export function hidratarVehiculos() {
  return repoVehiculos.hidratar().catch((e) => {
    console.warn('[vehiculos] hidratación fallida:', e);
    return { origen: 'local', total: obtenerFlotaVehiculos().length };
  });
}

export function esperarHidratacionVehiculos() {
  return repoVehiculos.esperarHidratacion();
}

export function buscarVehiculoCatalogo(query) {
  if (!query) return null;
  const flota = obtenerFlotaVehiculos();
  const qClean = query.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

  const exacto = flota.find(v => v.placa.replace(/[^A-Z0-9]/g, '').toUpperCase() === qClean);
  if (exacto) return exacto;

  return flota.find(v => v.placa.replace(/[^A-Z0-9]/g, '').toUpperCase().includes(qClean)) || null;
}

function sanitizarVehiculoCatalogo(vehiculo) {
  if (!vehiculo) {
    throw new Error('No se proporcionaron datos para el vehículo.');
  }

  const placaNorm = normalizarPlaca(vehiculo.placa);
  if (!placaNorm || placaNorm.length < 3) {
    throw new Error('La placa del vehículo es obligatoria y debe tener al menos 3 caracteres.');
  }

  const marcaNorm = (vehiculo.marca || '').trim();
  if (!marcaNorm || marcaNorm.length < 2) {
    throw new Error('La marca del vehículo es obligatoria.');
  }

  const modeloNorm = (vehiculo.modelo || '').trim();
  if (!modeloNorm || modeloNorm.length < 1) {
    throw new Error('El modelo del vehículo es obligatorio.');
  }

  if (/[0-9]/.test(marcaNorm)) {
    throw new Error('La marca del vehículo no debe contener números.');
  }
  if (/[^A-Za-z0-9ÁÉÍÓÚÜÑáéíóúüñ\s.'/-]/.test(modeloNorm)) {
    throw new Error('El modelo del vehículo no puede contener caracteres especiales.');
  }
  const motorNorm = (vehiculo.numMotor || '').trim();
  if (motorNorm && /[^A-Za-z0-9ÁÉÍÓÚÜÑáéíóúüñ\s.'/-]/.test(motorNorm)) {
    throw new Error('El número de motor no puede contener caracteres especiales.');
  }

  let anioValido = '';
  if (vehiculo.anio !== undefined && vehiculo.anio !== null && String(vehiculo.anio).trim() !== '') {
    const anioNum = parseInt(vehiculo.anio, 10);
    const anioMax = new Date().getFullYear() + 1;
    if (isNaN(anioNum) || anioNum < 1970 || anioNum > anioMax) {
      throw new Error(`El año del vehículo debe ser un año válido entre 1970 y ${anioMax}.`);
    }
    anioValido = String(anioNum);
  }

  const vinNorm = (vehiculo.vin || '').trim().toUpperCase();
  const errorVin = validarVIN(vinNorm);
  if (errorVin) {
    throw new Error(errorVin);
  }

  const departamentoNorm = (vehiculo.departamento || '').trim();

  return {
    ...vehiculo,
    placa: placaNorm,
    marca: marcaNorm,
    modelo: modeloNorm,
    tipo: (vehiculo.tipo || 'Camión de Reparto').trim(),
    numMotor: motorNorm.toUpperCase(),
    vin: vinNorm,
    anio: anioValido,
    conductorHabitual: (vehiculo.conductorHabitual || '').trim(),
    departamento: departamentoNorm,
    ruta: (vehiculo.ruta || '').trim(),
    observaciones: (vehiculo.observaciones || '').trim(),
    centroCosto: (vehiculo.centroCosto || '').trim()
      || centroCostoPorDepartamento(departamentoNorm)
  };
}

export function registrarVehiculoCatalogo(vehiculo) {
  const vehiculoSanitizado = sanitizarVehiculoCatalogo(vehiculo);
  const placaNorm = vehiculoSanitizado.placa;
  const marcaNorm = vehiculoSanitizado.marca;
  const modeloNorm = vehiculoSanitizado.modelo;
  const anioValido = vehiculoSanitizado.anio;

  const flota = obtenerFlotaVehiculos();
  const idx = flota.findIndex(v => normalizarPlaca(v.placa) === placaNorm);

  let registroGuardado;
  const esAlta = idx === -1;
  if (idx !== -1) {
    flota[idx] = { ...flota[idx], ...vehiculoSanitizado };
    registroGuardado = flota[idx];
  } else {
    flota.push(vehiculoSanitizado);
    registroGuardado = flota[flota.length - 1];
  }

  guardarFlotaVehiculos(flota);
  repoVehiculos.persistirUno(registroGuardado);
  registrarBitacora({
    tipo: TIPOS_BITACORA.VEHICULO,
    accion: esAlta ? 'crear' : 'editar',
    detalle: `${esAlta ? 'Registró' : 'Actualizó'} la unidad ${placaNorm} (${marcaNorm} ${modeloNorm})`,
    datos: { placa: placaNorm, marca: marcaNorm, modelo: modeloNorm, anio: anioValido },
  });
  return vehiculoSanitizado;
}

export function actualizarVehiculoCatalogo(placa, cambios = {}) {
  const placaNorm = normalizarPlaca(placa);
  if (!placaNorm) {
    throw new Error('Se requiere la placa del vehículo para actualizarlo.');
  }

  const flota = obtenerFlotaVehiculos();
  const actual = flota.find(v => normalizarPlaca(v.placa) === placaNorm);
  if (!actual) {
    throw new Error(`La unidad "${placaNorm}" no existe en el catálogo de flota.`);
  }

  return registrarVehiculoCatalogo({ ...actual, ...cambios, placa: actual.placa });
}

export function eliminarVehiculoCatalogo(placa, motivo = '') {
  let flota = obtenerFlotaVehiculos();
  const placaNorm = normalizarPlaca(placa);
  const previa = flota.find(v => normalizarPlaca(v.placa) === placaNorm);
  flota = flota.filter(v => normalizarPlaca(v.placa) !== placaNorm);
  guardarFlotaVehiculos(flota);
  repoVehiculos.borrarUno(placaNorm); 
  registrarBitacora({
    tipo: TIPOS_BITACORA.VEHICULO,
    accion: 'eliminar',
    detalle: `Eliminó del catálogo la unidad ${placaNorm}${previa ? ` (${previa.marca} ${previa.modelo})` : ''}${motivo ? `. Justificación: ${motivo}` : ''}`,
    datos: {
      placa: placaNorm,
      marca: previa?.marca || '',
      modelo: previa?.modelo || '',
      conductorHabitual: previa?.conductorHabitual || '',
      departamento: previa?.departamento || '',
      motivo: motivo || '',
    },
  });
}

const COLUMNAS_CSV = [
  ['placa', ['PLACA']],
  ['marca', ['MARCA']],
  ['modelo', ['MODELO']],
  ['numMotor', ['NÚMERO DE MOTOR', 'NUMERO_MOTOR', 'NUM MOTOR', 'MOTOR']],
  ['anio', ['AÑO', 'ANIO']],
  ['tipo', ['TIPO DE UNIDAD', 'TIPO_UNIDAD', 'TIPO']],
  ['conductorHabitual', ['CONDUCTOR HABITUAL', 'CONDUCTOR_HABITUAL', 'CONDUCTOR']],
  ['vin', ['VIN (NÚMERO DE SERIE)', 'VIN']],
  ['departamento', ['DEPARTAMENTO']],
  ['ruta', ['RUTA']],
  ['observaciones', ['OBSERVACIONES']],
];

const PLACA_EJEMPLO = 'EJEMPLO';

function detectarSeparador(texto) {
  let linea = '';
  let entreComillas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (c === '"') { entreComillas = !entreComillas; continue; }
    if (!entreComillas && (c === '\n' || c === '\r')) break;
    linea += c;
  }
  const cuenta = (sep) => linea.split(sep).length - 1;
  const comas = cuenta(',');
  const puntosYComa = cuenta(';');
  const tabulador = cuenta('\t');
  if (puntosYComa > comas && puntosYComa >= tabulador) return ';';
  if (tabulador > comas && tabulador > puntosYComa) return '\t';
  return ',';
}

function parsearCSV(texto) {
  const crudo = String(texto || '').replace(/^\uFEFF/, '');
  const separador = detectarSeparador(crudo);
  const filas = [];
  let fila = [];
  let campo = '';
  let entreComillas = false;

  for (let i = 0; i < crudo.length; i++) {
    const c = crudo[i];
    if (entreComillas) {
      if (c === '"') {
        if (crudo[i + 1] === '"') { campo += '"'; i++; }
        else entreComillas = false;
      } else campo += c;
    } else if (c === '"') {
      entreComillas = true;
    } else if (c === separador) {
      fila.push(campo); campo = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && crudo[i + 1] === '\n') i++;
      fila.push(campo); campo = '';
      filas.push(fila); fila = [];
    } else {
      campo += c;
    }
  }
  if (campo !== '' || fila.length > 0) {
    fila.push(campo);
    filas.push(fila);
  }

  return filas.filter(f => f.some(c => String(c).trim() !== ''));
}

function encabezadoNormalizado(valor) {
  return String(valor || '')
    .replace(/^\uFEFF/, '')
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

const SEPARADOR_PLANTILLA = ';';

export function generarPlantillaCSV() {
  const encabezados = [
    'PLACA', 'MARCA', 'MODELO', 'NÚMERO DE MOTOR', 'AÑO', 'TIPO DE UNIDAD',
    'CONDUCTOR HABITUAL', 'VIN (NÚMERO DE SERIE)', 'DEPARTAMENTO', 'RUTA', 'OBSERVACIONES',
  ].join(SEPARADOR_PLANTILLA);
  const ejemploCompleto = [
    PLACA_EJEMPLO, 'Hino', '300', 'HN012345', '2022', 'Camión de Reparto',
    'Juan Pérez', '1HGBH41JXMN109188', 'La Libertad',
    'Ruta 03 - Santa Tecla / Antiguo Cuscatlán / Lourdes',
    'Transporte de materia prima y harina',
  ].join(SEPARADOR_PLANTILLA);
  const ejemploMinimo = [
    'EJEMPLO-REQUERIDO', 'Toyota', 'Hilux', '', '', '', '', '', '', '', '',
  ].join(SEPARADOR_PLANTILLA);
  return `${encabezados}\n${ejemploCompleto}\n${ejemploMinimo}\n`;
}

export function decodificarCSVBuffer(buffer) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    try {
      return new TextDecoder('windows-1252').decode(buffer);
    } catch {
      return new TextDecoder('utf-8').decode(buffer);
    }
  }
}

export function prepararImportacionVehiculosCSV(textoCSV) {
  const filas = parsearCSV(textoCSV);
  if (filas.length <= 1) {
    throw new Error('El archivo CSV está vacío o no contiene filas de datos.');
  }

  const encabezados = filas[0].map(encabezadoNormalizado);
  const indice = {};
  COLUMNAS_CSV.forEach(([campo, nombres]) => {
    const opciones = nombres.map(encabezadoNormalizado);
    const i = encabezados.findIndex(h => opciones.includes(h));
    if (i !== -1) indice[campo] = i;
  });
  if (indice.placa === undefined || indice.marca === undefined || indice.modelo === undefined) {
    throw new Error('El archivo no tiene las columnas obligatorias PLACA, MARCA y MODELO.');
  }

  const preparadas = [];
  const motivos = [];
  const repetidas = [];
  const placasVistas = new Set();
  let omitidos = 0;

  for (let i = 1; i < filas.length; i++) {
    const fila = filas[i];
    const leer = (campo) => (
      indice[campo] !== undefined ? String(fila[indice[campo]] ?? '').trim() : ''
    );

    const crudo = {
      placa: normalizarPlaca(leer('placa')),
      marca: leer('marca'),
      modelo: leer('modelo'),
      numMotor: leer('numMotor'),
      anio: leer('anio'),
      tipo: leer('tipo'),
      conductorHabitual: leer('conductorHabitual'),
      vin: leer('vin'),
      departamento: leer('departamento'),
      ruta: leer('ruta'),
      observaciones: leer('observaciones'),
    };
    if (crudo.placa.startsWith(PLACA_EJEMPLO)) continue;

    if (!crudo.placa || !crudo.marca || !crudo.modelo) {
      omitidos++;
      if (motivos.length < 3) motivos.push(`fila ${i + 1}: faltan placa, marca o modelo`);
      continue;
    }

    try {
      sanitizarVehiculoCatalogo(crudo);
    } catch (e) {
      omitidos++;
      if (motivos.length < 3) motivos.push(`fila ${i + 1}: ${e.message}`);
      continue;
    }

    if (placasVistas.has(crudo.placa)) {
      repetidas.push(crudo.placa);
      continue;
    }
    placasVistas.add(crudo.placa);
    preparadas.push(crudo);
  }

  if (preparadas.length === 0) {
    throw new Error(
      `No se encontraron vehículos válidos (placa, marca y modelo son obligatorios).`
      + ` Omitidos: ${omitidos}.${motivos.length ? ` ${motivos.join('; ')}.` : ''}`
    );
  }

  const flotaActual = obtenerFlotaVehiculos();
  const placasEnFlota = new Set(flotaActual.map(v => normalizarPlaca(v.placa)));
  // Las placas ya dadas de alta se excluyen del lote: la importación sólo
  // agrega unidades nuevas y jamás modifica datos que ya están en el sistema.
  const nuevas = preparadas.filter(v => !placasEnFlota.has(v.placa));
  const existentes = preparadas
    .filter(v => placasEnFlota.has(v.placa))
    .map(v => v.placa);

  return {
    filas: nuevas,
    total: nuevas.length,
    omitidos,
    motivos,
    repetidas,
    existentes,
    altas: nuevas.length,
    actualizaciones: 0,
  };
}

export function aplicarImportacionVehiculosCSV(preparacion) {
  const filas = preparacion?.filas || [];
  const existentes = preparacion?.existentes || [];
  const repetidas = preparacion?.repetidas || [];
  const omitidos = preparacion?.omitidos || 0;

  if (!preparacion || (filas.length === 0 && existentes.length === 0)) {
    throw new Error('No hay vehículos preparados para importar.');
  }

  // Nada que agregar: todas las placas ya están en la flota. No se escribe
  // nada para que un archivo viejo jamás sobrescriba datos existentes.
  if (filas.length === 0) {
    return { total: 0, omitidos, altas: 0, actualizaciones: 0, repetidas, existentes: existentes.length };
  }

  const flotaActual = obtenerFlotaVehiculos();
  const mapa = new Map();
  flotaActual.forEach(v => mapa.set(normalizarPlaca(v.placa), v));

  const persistibles = [];
  filas.forEach((crudo) => {
    // Doble verificación: si la placa apareció en la flota entre la
    // preparación y la aplicación, se salta en lugar de sobrescribir.
    if (mapa.has(crudo.placa)) return;
    const registro = sanitizarVehiculoCatalogo({ ...crudo });
    mapa.set(registro.placa, registro);
    persistibles.push(registro);
  });

  if (persistibles.length > 0) {
    guardarFlotaVehiculos(Array.from(mapa.values()));
    persistibles.forEach((v) => repoVehiculos.persistirUno(v));
  }

  registrarBitacora({
    tipo: TIPOS_BITACORA.VEHICULO,
    accion: 'importar',
    detalle: `Importó ${persistibles.length} unidad(es) nueva(s) desde la plantilla CSV (${existentes.length} placa(s) ya existente(s) sin modificar, ${omitidos} omitida(s), ${repetidas.length} repetida(s))`,
    datos: {
      altas: persistibles.length,
      actualizaciones: 0,
      existentes: existentes.length,
      omitidos,
      repetidas,
      archivo: 'plantilla_vehiculos_pan_sinai.csv',
    },
  });

  return {
    total: persistibles.length,
    omitidos,
    altas: persistibles.length,
    actualizaciones: 0,
    repetidas,
    existentes: existentes.length,
  };
}

export function importarVehiculosCSV(textoCSV) {
  return aplicarImportacionVehiculosCSV(prepararImportacionVehiculosCSV(textoCSV));
}
