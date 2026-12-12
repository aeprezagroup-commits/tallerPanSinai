import BotonVolver from '../components/BotonVolver';
import { useState, useEffect, useRef } from 'react';
import { normalizarPlaca } from '../utils/placas';
import { formatearTelefono, soloDigitos, filtrarVIN, validarVIN, filtrarTexto, filtrarAlfanumerico, copiarAlPortapapeles } from '../utils/formato';
import { Link } from 'react-router-dom';
import {
  TbTruck,
  TbDownload,
  TbUpload,
  TbPlus,
  TbTrash,
  TbPencil,
  TbCheck,
  TbX,
  TbSearch,
  TbPrinter,
  TbPhone,
  TbMapPin,
  TbAlertCircle,
  TbRefresh,
  TbLock,
  TbShield,
} from '../icons';
import {
  obtenerPersonalVisible, obtenerUsuarios, agregarUsuario, eliminarUsuario,
  alternarEstadoUsuario, actualizarUsuario, reiniciarPassword, prepararAccesos,
  zonaTexto
} from '../services/usuariosService';
import {
  obtenerFlotaVehiculos, registrarVehiculoCatalogo, eliminarVehiculoCatalogo,
  generarPlantillaCSV, prepararImportacionVehiculosCSV, aplicarImportacionVehiculosCSV,
  decodificarCSVBuffer, obtenerConductores,
  DEPARTAMENTOS_EL_SALVADOR, centroCostoPorDepartamento,
  obtenerRutasPorDepartamento, ANIOS_VEHICULO, opcionesCatalogo
} from '../services/vehiculosService';
import { CENTROS_COSTO } from '../services/gastosService';
import { eliminarFotosVehiculo, mapaEstadoFotos } from '../services/fotosVehiculoService';
import { useToast } from '../components/ToastContext';
import { useAuth } from '../context/AuthContext';
import { validarPassword } from '../utils/passwords';
import { descargarCSV } from '../utils/exportaciones';
import { isFirebaseConfigured } from '../firebase/config';
import ModalPortal from '../components/ModalPortal';
import ResumenErrores from '../components/ResumenErrores';
import IconoMascara from '../components/IconoMascara';
import useDatosSinGuardar, { AVISO_DATOS_SIN_GUARDAR } from '../hooks/useDatosSinGuardar';
import { generarQrDataURL } from '../utils/qr';

const CARGOS_SISTEMA = [
  'Mecánico General',
  'Mecánico Diésel',
  'Mecánico Gasolina',
  'Electricista Automotriz',
  'Técnico en Frenos y Suspensión',
  'Jefe de Taller',
  'Auxiliar de Mantenimiento',
  'Motorista / Conductor',
  'Administrador de Taller',
  'Supervisor de Flota',
  'Encargado de Bodega / Almacén'
];

export default function Admin({ seccion = 'personal' }) {
  const esPersonal = seccion !== 'vehiculos';
  const [usuarios, setUsuarios] = useState(obtenerPersonalVisible);
  const [flota, setFlota] = useState(obtenerFlotaVehiculos);
  const [busquedaVehiculo, setBusquedaVehiculo] = useState('');
  const [busquedaUsuario, setBusquedaUsuario] = useState('');
  const [qrModalVehiculo, setQrModalVehiculo] = useState(null);
  // QR generado localmente: la placa no sale del navegador (antes se enviaba
  // a api.qrserver.com, un tercero sin acuerdo de confidencialidad).
  const [qrImagen, setQrImagen] = useState(null);
  const [qrError, setQrError] = useState('');
  const fileInputRef = useRef(null);
  const { addToast, confirm } = useToast();
  const { currentUser } = useAuth();

  const [reinicioPassword, setReinicioPassword] = useState(null);
  const [preparandoAccesos, setPreparandoAccesos] = useState(false);

  const [erroresUsuario, setErroresUsuario] = useState({});
  const [erroresVehiculo, setErroresVehiculo] = useState({});

  const FORM_USUARIO_VACIO = {
    nombre: '',
    password: '',
    rol: 'mecanico',
    cargo: '',
    sexo: '',
    telefono: '',
    departamento: '',
    rutas: []
  };
  const [nuevoUsuario, setNuevoUsuario] = useState(FORM_USUARIO_VACIO);
  const [usuarioEditando, setUsuarioEditando] = useState(null);
  const [usuarioBase, setUsuarioBase] = useState(null);

  const [verFormUsuario, setVerFormUsuario] = useState(false);
  const [verFormVehiculo, setVerFormVehiculo] = useState(false);

  const VEHICULO_INICIAL = {
    placa: '',
    marca: '',
    modelo: '',
    numMotor: '',
    vin: '',
    anio: '',
    tipo: 'Camión de Reparto',
    conductorHabitual: '',
    departamento: '',
    ruta: '',
    observaciones: ''
  };
  const [nuevoVehiculo, setNuevoVehiculo] = useState(VEHICULO_INICIAL);

  const sucioNuevoUsuario =
    verFormUsuario &&
    !usuarioEditando &&
    Object.keys(FORM_USUARIO_VACIO).some(
      k => JSON.stringify(nuevoUsuario[k]) !== JSON.stringify(FORM_USUARIO_VACIO[k])
    );
  const sucioEdicionUsuario =
    verFormUsuario &&
    Boolean(usuarioEditando) &&
    Boolean(usuarioBase) &&
    Object.keys(FORM_USUARIO_VACIO).some(
      k => JSON.stringify(nuevoUsuario[k]) !== JSON.stringify(usuarioBase[k])
    );
  const sucioNuevoVehiculo =
    verFormVehiculo &&
    Object.keys(VEHICULO_INICIAL).some(
      k => String(nuevoVehiculo[k] ?? '') !== String(VEHICULO_INICIAL[k] ?? '')
    );

  const [asignacionVehiculo, setAsignacionVehiculo] = useState(null);
  const [asignacionBase, setAsignacionBase] = useState(null);
  const sucioAsignacion = Boolean(
    asignacionVehiculo &&
    asignacionBase &&
    ['ruta', 'departamento', 'centroCosto'].some(
      k => (asignacionVehiculo[k] || '') !== (asignacionBase[k] || '')
    )
  );

  useDatosSinGuardar(
    sucioNuevoUsuario || sucioEdicionUsuario || sucioNuevoVehiculo || sucioAsignacion,
    confirm
  );

  const cerrarAsignacion = async () => {
    if (sucioAsignacion) {
      const ok = await confirm({
        title: '¿Cerrar la asignación?',
        message: AVISO_DATOS_SIN_GUARDAR,
        confirmText: 'Sí, salir',
        cancelText: 'Seguir aquí',
      });
      if (!ok) return;
    }
    setAsignacionVehiculo(null);
    setAsignacionBase(null);
  };

  const cargarDatos = () => {
    setUsuarios(obtenerPersonalVisible());
    setFlota(obtenerFlotaVehiculos());
  };

  // Usuarios que aún no están en su forma final (cuenta creada, id = uid y
  // sin contraseña guardada). Se recalcula en cada render.
  const accesosPendientes = isFirebaseConfigured
    ? obtenerUsuarios().filter((u) => !u.uid || u.id !== u.uid || u.password).length
    : 0;

  const [fotosEstado, setFotosEstado] = useState({});

  const cargarEstadoFotos = async () => {
    try {
      const mapa = await mapaEstadoFotos();
      setFotosEstado(mapa || {});
    } catch (err) {
      console.warn('No se pudo cargar el estado fotográfico:', err);
    }
  };

  useEffect(() => {
    if (esPersonal) return undefined;
    let vivo = true;
    mapaEstadoFotos()
      .then((mapa) => { if (vivo) setFotosEstado(mapa || {}); })
      .catch((err) => {
        console.warn('No se pudo cargar el estado fotográfico:', err);
      });
    return () => { vivo = false; };
  }, [seccion, esPersonal]);

  useEffect(() => {
    const handleUsersUpdate = () => setUsuarios(obtenerPersonalVisible());
    const handleVehiclesUpdate = () => setFlota(obtenerFlotaVehiculos());

    window.addEventListener('pan_sinai_users_updated', handleUsersUpdate);
    window.addEventListener('pan_sinai_vehicles_updated', handleVehiclesUpdate);

    return () => {
      window.removeEventListener('pan_sinai_users_updated', handleUsersUpdate);
      window.removeEventListener('pan_sinai_vehicles_updated', handleVehiclesUpdate);
    };
  }, []);

  // Genera el QR en el propio navegador al abrir el modal. El import es
  // dinámico: qrcode-generator sólo se descarga en el momento en que se pide
  // un código, así que no pesa en la carga inicial de Administración.
  // El limpiado se hace en el evento de apertura (abrirQr) para no encadenar
  // renders desde dentro del efecto.
  useEffect(() => {
    if (!qrModalVehiculo) return undefined;
    let vivo = true;
    generarQrDataURL(`PANSINAI:${qrModalVehiculo.placa || ''}`)
      .then((url) => { if (vivo) setQrImagen(url); })
      .catch((err) => {
        console.warn('No se pudo generar el código QR:', err);
        if (vivo) setQrError('No se pudo generar el código QR. Inténtelo de nuevo.');
      });
    return () => { vivo = false; };
  }, [qrModalVehiculo]);

  const abrirQr = (vehiculo) => {
    setQrImagen(null);
    setQrError('');
    setQrModalVehiculo(vehiculo);
  };

  const toggleRuta = (ruta) => {
    setNuevoUsuario(prev => {
      const rutas = Array.isArray(prev.rutas) ? prev.rutas : [];
      return {
        ...prev,
        rutas: rutas.includes(ruta) ? rutas.filter(r => r !== ruta) : [...rutas, ruta]
      };
    });
  };

  const handleEditarUsuario = (u) => {
    setUsuarioEditando(u.id);
    const base = {
      nombre: u.nombre || '',
      password: '',
      rol: u.rol || 'mecanico',
      cargo: u.cargo || '',
      sexo: u.sexo || '',
      telefono: soloDigitos(u.telefono || ''),
      departamento: u.departamento || '',
      // Sólo se conservan las rutas del departamento del usuario: una ruta
      // de otra zona queda ocultas en los chips pero se guardaría, y la app
      // la tomaría como su zona real (las rutas tienen prioridad).
      rutas: (Array.isArray(u.rutas) ? u.rutas : [])
        .filter(r => !u.departamento || obtenerRutasPorDepartamento(u.departamento).includes(r))
    };
    setNuevoUsuario(base);
    setUsuarioBase({ ...base, rutas: [...base.rutas] });
    setVerFormUsuario(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleCancelarEdicion = () => {
    setUsuarioEditando(null);
    setUsuarioBase(null);
    setNuevoUsuario(FORM_USUARIO_VACIO);
    setVerFormUsuario(false);
  };

  const alternarFormularioNuevo = () => {
    if (!esPersonal) {
      setVerFormVehiculo(v => !v);
      return;
    }
    const abierto = verFormUsuario || Boolean(usuarioEditando);
    handleCancelarEdicion();
    setVerFormUsuario(!abierto);
  };

  const handleCrearUsuario = async (e) => {
    e.preventDefault();
    const errores = {};
    const nombre = (nuevoUsuario.nombre || '').trim();
    const password = (nuevoUsuario.password || '').trim();

    if (!nombre || nombre.length < 3) {
      errores.nombre = 'El nombre debe tener al menos 3 caracteres.';
    } else if (!usuarioEditando && usuarios.some(u => u.nombre?.trim().toLowerCase() === nombre.toLowerCase())) {
      errores.nombre = 'Ya existe un usuario con este nombre.';
    }

    const cambiaPassword = usuarioEditando && password.length > 0;
    if (cambiaPassword) {
      const errorPassword = validarPassword(password);
      if (errorPassword) errores.password = errorPassword;
    }

    if (Object.keys(errores).length > 0) {
      setErroresUsuario(errores);
      addToast('Revisa los campos marcados.', 'error');
      return;
    }
    setErroresUsuario({});

    const confirmado = await confirm({
      title: usuarioEditando ? '¿Guardar cambios del usuario?' : '¿Crear un usuario nuevo?',
      message: usuarioEditando
        ? `Se actualizarán los datos de "${nombre}".`
        : 'Se generará una contraseña temporal, única para este usuario, que se mostrará al finalizar. Deberá cambiarla al ingresar.',
      confirmText: usuarioEditando ? 'Sí, guardar cambios' : 'Sí, crear usuario',
      cancelText: 'Cancelar',
      danger: false
    });
    if (!confirmado) return;

    try {
      if (usuarioEditando) {
        const cambios = { ...nuevoUsuario, nombre };
        if (!password) delete cambios.password;
        await actualizarUsuario(usuarioEditando, cambios);
        addToast(`Datos de "${nombre}" actualizados.`, 'success');
      } else {
        const creado = await agregarUsuario({
          ...nuevoUsuario,
          nombre
        });
        const temporal = creado?.passwordTemporal;
        addToast(
          temporal
            ? `Personal registrado. Contraseña temporal: ${temporal} (deberá cambiarla al ingresar).`
            : 'Personal registrado.',
          'success',
          8000
        );
      }
      setUsuarioEditando(null);
      setUsuarioBase(null);
      setNuevoUsuario(FORM_USUARIO_VACIO);
      setVerFormUsuario(false);
      cargarDatos();
    } catch (err) {
      console.error('Error al guardar usuario:', err);
      addToast(err.message || 'Error al guardar usuario', 'error');
    }
  };

  const handleEliminarUsuario = async (id, nombre) => {
    const motivo = await confirm({
      title: '¿Eliminar personal del taller?',
      message: `Se eliminará a "${nombre}" y sus credenciales de acceso.`,
      confirmText: 'Sí, eliminar personal',
      cancelText: 'Cancelar',
      danger: true,
      input: {
        label: 'Justificación de la eliminación *',
        placeholder: 'Motivo (ej. renuncia, fin de contrato, duplicidad)...',
        minLength: 10,
        rows: 3
      }
    });
    if (motivo) {
      try {
        await eliminarUsuario(id, motivo);
        addToast(`Personal "${nombre}" eliminado del sistema`, 'info');
        cargarDatos();
      } catch (e) {
        addToast(e?.message || 'No se pudo eliminar al personal.', 'error');
      }
    }
  };

  const handleToggleEstado = async (u) => {
    const activar = u.activo === false;
    if (!activar && u.id === currentUser?.id) {
      addToast('No puedes inactivar tu propia cuenta.', 'error');
      return;
    }
    const confirmado = await confirm({
      title: activar ? '¿Activar usuario?' : '¿Inactivar usuario?',
      message: activar
        ? `"${u.nombre}" podrá volver a iniciar sesión en el sistema.`
        : `"${u.nombre}" dejará de poder iniciar sesión hasta que lo actives de nuevo.`,
      confirmText: activar ? 'Sí, activar' : 'Sí, inactivar',
      cancelText: 'Cancelar',
      danger: !activar
    });
    if (!confirmado) return;

    try {
      await alternarEstadoUsuario(u.id);
      addToast(activar ? `Usuario "${u.nombre}" activado` : `Usuario "${u.nombre}" inactivado`, 'info');
      cargarDatos();
    } catch (e) {
      addToast(e?.message || 'No se pudo cambiar el estado del usuario.', 'error');
    }
  };

  const handleReiniciarPassword = async (u) => {
    const confirmado = await confirm({
      title: '¿Reiniciar la contraseña?',
      message: `Se generará una contraseña temporal para "${u.nombre}" y la actual dejará de funcionar.`,
      confirmText: 'Sí, reiniciar',
      cancelText: 'Cancelar',
      danger: true
    });
    if (!confirmado) return;

    try {
      const { temporal } = await reiniciarPassword(u.id, {
        por: currentUser?.nombre || 'Administración'
      });
      setReinicioPassword({ usuario: u, temporal, confirmada: false });
      cargarDatos();
      addToast(`Contraseña de "${u.nombre}" reiniciada`, 'success');
    } catch (err) {
      console.error('Error al reiniciar contraseña:', err);
      addToast(err.message || 'No se pudo reiniciar la contraseña', 'error');
    }
  };

  const copiarPasswordTemporal = async () => {
    if (!reinicioPassword?.temporal) return;
    // Se usa el helper con respaldo; el API moderno sólo está denegado
    // en algunos equipos y antes el botón no servía para nada.
    const copiado = await copiarAlPortapapeles(reinicioPassword.temporal);
    addToast(
      copiado
        ? 'Contraseña temporal copiada'
        : 'No se pudo copiar. Seleccione el texto y cópielo manualmente.',
      copiado ? 'success' : 'warning'
    );
  };

  const handlePrepararAccesos = async () => {
    if (preparandoAccesos || !isFirebaseConfigured) return;

    const pendientes = obtenerUsuarios().filter((u) => !u.uid || u.id !== u.uid || u.password).length;
    if (pendientes === 0) {
      addToast('Todos los accesos ya están preparados.', 'success');
      return;
    }

    const confirmado = await confirm({
      title: '¿Preparar los accesos?',
      message: `Se crearán las cuentas que falten con una contraseña temporal única cada una, se reindexarán los usuarios con su uid y se eliminarán las contraseñas guardadas (${pendientes} por preparar). Las contraseñas nuevas se descargarán en un archivo CSV.`,
      confirmText: 'Sí, preparar',
      cancelText: 'Cancelar',
      danger: false
    });
    if (!confirmado) return;

    setPreparandoAccesos(true);
    try {
      const resultados = await prepararAccesos({ por: currentUser?.nombre || 'Administración' });
      const creadas = resultados.filter((r) => r.password);
      const errores = resultados.filter((r) => r.estado === 'error');

      if (creadas.length > 0) {
        descargarCSV(
          'contraseñas_temporales_pan_sinai.csv',
          ['Nombre', 'Rol', 'Contraseña temporal'],
          creadas.map((r) => [r.nombre, r.rol, r.password])
        );
      }

      if (errores.length > 0) {
        addToast(
          `${creadas.length} cuenta(s) creada(s); ${errores.length} fallaron (${errores[0].nombre}: ${errores[0].detalle}). Reintente preparar los accesos.`,
          'error',
          12000
        );
      } else {
        addToast(
          creadas.length > 0
            ? `Accesos preparados (${resultados.length} usuario(s)). Descargue el CSV con las ${creadas.length} contraseña(s) temporal(es).`
            : `Accesos preparados (${resultados.length} usuario(s) reindexados).`,
          'success',
          9000
        );
      }
      cargarDatos();
    } catch (err) {
      addToast(err?.message || 'No se pudieron preparar los accesos.', 'error');
    } finally {
      setPreparandoAccesos(false);
    }
  };

  const handleCrearVehiculo = async (e) => {
    e.preventDefault();
    const errores = {};
    const placa = normalizarPlaca(nuevoVehiculo.placa);
    const marca = (nuevoVehiculo.marca || '').trim();
    const modelo = (nuevoVehiculo.modelo || '').trim();
    const anio = String(nuevoVehiculo.anio || '').trim();
    const vin = (nuevoVehiculo.vin || '').trim().toUpperCase();

    if (!placa || placa.length < 3) {
      errores.placa = 'La placa es obligatoria (mínimo 3 caracteres alfanuméricos).';
    }
    if (!marca || marca.length < 2) {
      errores.marca = 'La marca del vehículo es obligatoria.';
    }
    if (!modelo) {
      errores.modelo = 'El modelo del vehículo es obligatorio.';
    }
    if (anio) {
      const anioNum = parseInt(anio, 10);
      const anioMax = new Date().getFullYear() + 1;
      if (isNaN(anioNum) || anioNum < 1970 || anioNum > anioMax) {
        errores.anio = `Año inválido (debe ser un año entre 1970 y ${anioMax}).`;
      }
    }
    const errorVin = validarVIN(vin);
    if (errorVin) {
      errores.vin = errorVin;
    }

    if (Object.keys(errores).length > 0) {
      setErroresVehiculo(errores);
      addToast('Revisa los campos marcados.', 'error');
      return;
    }
    setErroresVehiculo({});

    const yaExiste = flota.some(v => normalizarPlaca(v.placa) === placa);
    if (yaExiste) {
      const confirmarActualizacion = await confirm({
        title: 'Vehículo ya existente en flota',
        message: `La placa "${placa}" ya está registrada. ¿Actualizar sus datos técnicos?`,
        confirmText: 'Actualizar vehículo',
        cancelText: 'Cancelar',
        danger: false
      });
      if (!confirmarActualizacion) return;
    } else {
      const confirmado = await confirm({
        title: '¿Registrar vehículo en la flota?',
        message: `Se dará de alta la placa "${placa}" (${marca} ${modelo}) en el catálogo del taller.`,
        confirmText: 'Sí, registrar vehículo',
        cancelText: 'Cancelar',
        danger: false
      });
      if (!confirmado) return;
    }

    try {
      registrarVehiculoCatalogo({
        ...nuevoVehiculo,
        placa,
        marca,
        modelo,
        vin,
        anio,
        centroCosto: centroCostoPorDepartamento(nuevoVehiculo.departamento)
      });
      addToast(`Vehículo ${placa} registrado en la flota.`, 'success');
      setNuevoVehiculo({
        placa: '',
        marca: '',
        modelo: '',
        numMotor: '',
        vin: '',
        anio: '',
        tipo: 'Camión de Reparto',
        conductorHabitual: '',
        departamento: '',
        ruta: '',
        observaciones: ''
      });
      setVerFormVehiculo(false);
      cargarDatos();
      cargarEstadoFotos();
    } catch (err) {
      console.error(err);
      addToast(err.message || 'Error al registrar el vehículo', 'error');
    }
  };

  const handleGuardarAsignacion = async (e) => {
    e.preventDefault();
    if (!asignacionVehiculo) return;

    const confirmado = await confirm({
      title: '¿Guardar asignación de la unidad?',
      message: `La placa "${asignacionVehiculo.placa}" quedará asignada a ${asignacionVehiculo.ruta || 'sin ruta definida'}.`,
      confirmText: 'Sí, guardar asignación',
      cancelText: 'Cancelar',
      danger: false
    });
    if (!confirmado) return;

    try {
      registrarVehiculoCatalogo({
        ...asignacionVehiculo,
        departamento: asignacionVehiculo.departamento || '',
        ruta: asignacionVehiculo.ruta || '',
        centroCosto: (asignacionVehiculo.centroCosto || '').trim().toUpperCase()
          || centroCostoPorDepartamento(asignacionVehiculo.departamento)
      });
      addToast(`Asignación actualizada: ${asignacionVehiculo.placa} → ${asignacionVehiculo.ruta || 'Sin ruta'}.`, 'success');
      setAsignacionVehiculo(null);
      setAsignacionBase(null);
      cargarDatos();
    } catch (err) {
      console.error(err);
      addToast(err.message || 'Error al guardar la asignación', 'error');
    }
  };

  const handleEliminarVehiculo = async (placa) => {
    const motivo = await confirm({
      title: '¿Dar de baja unidad de flota?',
      message: `¿Dar de baja el vehículo con placa "${placa}" del inventario activo? ` +
        'Se retirará del catálogo de flota operacional y SE ELIMINARÁN TODAS SUS FOTOS: ' +
        'las 4 de estado y las guardadas en sus órdenes (ingreso y salida), para liberar espacio. ' +
        'Esta acción no se puede deshacer.',
      confirmText: 'Sí, dar de baja',
      cancelText: 'Cancelar',
      danger: true,
      input: {
        label: 'Justificación de la baja *',
        placeholder: 'Motivo de la baja (ej. Unidad vendida, fuera de servicio, reemplazo por unidad nueva...)...',
        minLength: 10,
        rows: 3
      }
    });
    if (!motivo) return;

    eliminarVehiculoCatalogo(placa, motivo);

    try {
      const res = await eliminarFotosVehiculo(placa);
      const mb = res.bytesLiberados > 0
        ? ` y se liberaron ~${(res.bytesLiberados / 1048576).toFixed(2)} MB de sus ${res.ordenesLimpiadas} orden(es)`
        : '';
      addToast(
        `Vehículo ${placa} dado de baja. Se eliminaron ${res.archivosBorrados} archivo(s)${mb}.`,
        'info',
        7000
      );
    } catch (err) {
      console.error(err);
      addToast(
        `Baja registrada, pero no se pudieron eliminar todas las fotos: ${err.message}`,
        'warning',
        7000
      );
    }
    cargarDatos();
    cargarEstadoFotos();
  };

  const handleDescargarPlantilla = () => {
    const csvContent = '\uFEFF' + generarPlantillaCSV();
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', 'plantilla_vehiculos_pan_sinai.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    addToast('Plantilla CSV descargada.', 'success');
  };

  const handleSubirArchivoCSV = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;

    let preparacion;
    try {
      preparacion = prepararImportacionVehiculosCSV(decodificarCSVBuffer(await file.arrayBuffer()));
    } catch (err) {
      addToast(`Error al procesar CSV: ${err.message}`, 'error', 7000);
      return;
    }

    const { total, altas, existentes, repetidas, omitidos, motivos } = preparacion;
    const lista = (items) => `${items.slice(0, 3).join(', ')}${items.length > 3 ? ', …' : ''}`;

    // Todas las placas del archivo ya están en la flota: no hay nada nuevo
    // que agregar y no se debe ni preguntar, para que un archivo viejo no
    // pueda tocar los datos existentes.
    if (total === 0) {
      addToast(
        existentes.length
          ? `No hay unidades nuevas: las ${existentes.length} placa(s) del archivo ya existen en la flota y no se modifican (${lista(existentes)}).`
          : 'No se encontraron unidades nuevas para importar en el archivo.',
        'info',
        7000
      );
      return;
    }

    const lineas = [
      `Archivo "${file.name}": ${total} unidad(es) nueva(s) lista(s) para dar de alta.`,
      `• Nuevas para la flota: ${altas}`,
    ];
    if (existentes.length) {
      lineas.push(`• Ya existen en el sistema, NO se modifican: ${existentes.length} (${lista(existentes)})`);
    }
    if (repetidas.length) {
      lineas.push(`• Placas repetidas en el archivo, se conserva la primera fila: ${repetidas.length} (${lista(repetidas)})`);
    }
    if (omitidos) {
      lineas.push(`• Filas omitidas: ${omitidos}${motivos.length ? ` (${motivos.join('; ')})` : ''}`);
    }
    lineas.push('¿Desea continuar?');

    const confirmado = await confirm({
      title: '¿Importar archivo de vehículos?',
      message: lineas.join('\n'),
      confirmText: `Sí, importar ${total}`,
      cancelText: 'Cancelar',
      danger: false
    });
    if (!confirmado) return;

    try {
      const res = aplicarImportacionVehiculosCSV(preparacion);
      const partes = [`${res.altas} nueva(s)`];
      if (res.existentes) partes.push(`${res.existentes} existente(s) sin tocar`);
      if (res.omitidos) partes.push(`${res.omitidos} omitida(s)`);
      if (res.repetidas.length) partes.push(`${res.repetidas.length} repetida(s)`);
      addToast(
        `Importación lista: ${res.total} vehículo(s) — ${partes.join(', ')}.`,
        res.omitidos || res.repetidas.length ? 'warning' : 'success',
        7000
      );
      cargarDatos();
    } catch (err) {
      addToast(`Error al importar el CSV: ${err.message}`, 'error', 7000);
    }
  };

  const flotaFiltrada = flota.filter(v =>
    !busquedaVehiculo ||
    v.placa.toLowerCase().includes(busquedaVehiculo.toLowerCase()) ||
    v.marca.toLowerCase().includes(busquedaVehiculo.toLowerCase()) ||
    v.modelo.toLowerCase().includes(busquedaVehiculo.toLowerCase()) ||
    v.conductorHabitual?.toLowerCase().includes(busquedaVehiculo.toLowerCase()) ||
    v.ruta?.toLowerCase().includes(busquedaVehiculo.toLowerCase()) ||
    v.departamento?.toLowerCase().includes(busquedaVehiculo.toLowerCase())
  );

  const qUsuario = busquedaUsuario.trim().toLowerCase();
  const qUsuarioTel = qUsuario.replace(/\D/g, '');
  const usuariosFiltrados = usuarios.filter(u =>
    !qUsuario ||
    (u.nombre || '').toLowerCase().includes(qUsuario) ||
    (u.cargo || '').toLowerCase().includes(qUsuario) ||
    (u.rol || '').toLowerCase().includes(qUsuario) ||
    (qUsuarioTel
      ? String(u.telefono || '').replace(/\D/g, '').includes(qUsuarioTel)
      : (u.telefono || '').toLowerCase().includes(qUsuario)) ||
    zonaTexto(u).toLowerCase().includes(qUsuario)
  );

  const formularioAbierto = esPersonal ? verFormUsuario || Boolean(usuarioEditando) : verFormVehiculo;

  return (
    <div className="animate-fade-in">
      <div
        className="page-header"
        style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 16 }}
      >
        <div>
          <BotonVolver a="/admin" etiqueta="Volver al Panel" />
          <h1>{esPersonal ? 'Personal y Accesos' : 'Vehículos y Flota'}</h1>
          <p>
            {esPersonal
              ? `Usuarios, roles y accesos (${usuarios.length} registrados)`
              : `Flota, códigos QR y carga masiva (${flota.length} unidades)`}
          </p>
        </div>

        <div style={{ display: 'flex', gap: 10, flexShrink: 0, flexWrap: 'wrap' }}>
          {esPersonal && accesosPendientes > 0 && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handlePrepararAccesos}
              disabled={preparandoAccesos}
              title="Crea las cuentas de acceso que falten con contraseñas temporales únicas, reindexa cada usuario con su uid y elimina las contraseñas guardadas en la base de datos"
            >
              <TbShield />
              {preparandoAccesos ? 'Preparando…' : `Preparar accesos (${accesosPendientes})`}
            </button>
          )}

          <button
            type="button"
            className={`btn ${formularioAbierto ? 'btn-secondary' : 'btn-primary'}`}
            onClick={async () => {
              if (formularioAbierto && (sucioNuevoUsuario || sucioEdicionUsuario || sucioNuevoVehiculo)) {
                const ok = await confirm({
                  title: '¿Cerrar el formulario?',
                  message: AVISO_DATOS_SIN_GUARDAR,
                  confirmText: 'Sí, salir',
                  cancelText: 'Seguir aquí',
                });
                if (!ok) return;
              }
              alternarFormularioNuevo();
            }}
            style={{ flexShrink: 0 }}
          >
            {formularioAbierto ? <TbX /> : <TbPlus />}
            {formularioAbierto ? 'Cerrar' : esPersonal ? 'Nuevo Usuario' : 'Nuevo Vehículo'}
          </button>
        </div>
      </div>

      {esPersonal && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))', gap: 16 }}>
          {(verFormUsuario || usuarioEditando) && (
            <div className="card">
              <div className="form-section-title" style={{ marginTop: 0 }}>
                <IconoMascara className="icon" src="/iconos/personal-taller.png" size={16} />
                {usuarioEditando ? 'Editar Personal / Zona de Operación' : 'Agregar Nuevo Mecánico / Usuario'}
              </div>

              <ResumenErrores errores={erroresUsuario} />

              <form onSubmit={handleCrearUsuario} noValidate>
                <div className="form-group" style={{ marginBottom: 9 }}>
                  <label className="form-label">
                    Nombre Completo <span className="label-required">*</span>
                  </label>
                  <input
                    type="text"
                    className={`form-input name-field ${erroresUsuario.nombre ? 'is-invalid' : ''}`}
                    placeholder="Nombre y apellido"
                    value={nuevoUsuario.nombre}
                    onChange={e => {
                      setNuevoUsuario({ ...nuevoUsuario, nombre: filtrarTexto(e.target.value) });
                      if (erroresUsuario.nombre) setErroresUsuario({ ...erroresUsuario, nombre: null });
                    }}
                  />
                  {erroresUsuario.nombre && (
                    <span className="field-error"><TbAlertCircle size={13} /> {erroresUsuario.nombre}</span>
                  )}
                </div>

                {usuarioEditando ? (
                  <div className="form-group" style={{ marginBottom: 9 }}>
                    <label className="form-label">
                      Contraseña de Acceso (Opcional)
                    </label>
                    <input
                      type="password"
                      className={`form-input ${erroresUsuario.password ? 'is-invalid' : ''}`}
                      placeholder="Dejar vacío para conservar la actual"
                      value={nuevoUsuario.password}
                      onChange={e => {
                        setNuevoUsuario({ ...nuevoUsuario, password: e.target.value });
                        if (erroresUsuario.password) setErroresUsuario({ ...erroresUsuario, password: null });
                      }}
                      autoComplete="new-password"
                    />
                    {erroresUsuario.password ? (
                      <span className="field-error"><TbAlertCircle size={13} /> {erroresUsuario.password}</span>
                    ) : (
                      <small style={{ fontSize: 10.5, color: 'var(--color-text-muted)' }}>
                        Dejar en blanco para mantener la contraseña actual.
                      </small>
                    )}
                  </div>
                ) : (
                  <div style={{
                    padding: '10px 12px',
                    background: 'rgba(134,153,46,0.08)',
                    border: '1px solid var(--color-border)',
                    borderRadius: 'var(--radius-sm)',
                    marginBottom: 12,
                    fontSize: 12,
                    color: 'var(--color-text-secondary)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8
                  }}>
                    <TbLock style={{ color: 'var(--color-accent)', flexShrink: 0 }} size={16} />
                    <span>
                      Contraseña temporal: se generará una contraseña única al guardar y se mostrará una sola vez. El usuario deberá crear la suya al ingresar.
                    </span>
                  </div>
                )}

                <div className="form-group" style={{ marginBottom: 9 }}>
                  <label className="form-label">Rol en el Sistema *</label>
                  <select
                    className="form-select"
                    value={nuevoUsuario.rol}
                    onChange={e => setNuevoUsuario({ ...nuevoUsuario, rol: e.target.value })}
                  >
                    <option value="mecanico">Mecánico / Técnico</option>
                    <option value="encargado">Encargado de Taller</option>
                    <option value="admin">Administrador General</option>
                  </select>
                </div>

                <div className="form-group" style={{ marginBottom: 9 }}>
                  <label className="form-label">Cargo o Especialidad</label>
                  <select
                    className="form-select"
                    value={nuevoUsuario.cargo}
                    onChange={e => setNuevoUsuario({ ...nuevoUsuario, cargo: e.target.value })}
                  >
                    <option value="">— Seleccione el cargo o especialidad —</option>
                    {opcionesCatalogo(CARGOS_SISTEMA, nuevoUsuario.cargo).map(cg => (
                      <option key={cg} value={cg}>{cg}</option>
                    ))}
                  </select>
                </div>

                <div className="form-group" style={{ marginBottom: 9 }}>
                  <label className="form-label">Masculino o Femenino</label>
                  <select
                    className="form-select"
                    value={nuevoUsuario.sexo}
                    onChange={e => setNuevoUsuario({ ...nuevoUsuario, sexo: e.target.value })}
                  >
                    <option value="">— Sin especificar —</option>
                    <option value="mujer">Femenino</option>
                    <option value="hombre">Masculino</option>
                  </select>
                  <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                    Define el saludo del sistema ("Bienvenida" / "Bienvenido").
                  </span>
                </div>

                <div className="form-group" style={{ marginBottom: 9 }}>
                  <label className="form-label">Teléfono de Contacto</label>
                  <input
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel-national"
                    maxLength={15}
                    className="form-input"
                    placeholder="Solo dígitos (ej. 71234567)"
                    value={nuevoUsuario.telefono}
                    onChange={e => setNuevoUsuario({
                      ...nuevoUsuario,
                      telefono: e.target.value.replace(/\D/g, '').slice(0, 15)
                    })}
                  />
                </div>

                <div className="form-group" style={{ marginBottom: 9 }}>
                  <label className="form-label">Zona: Departamento</label>
                  <select
                    className="form-select"
                    value={nuevoUsuario.departamento}
                    onChange={e => {
                      const depto = e.target.value;
                      const permitidas = obtenerRutasPorDepartamento(depto);
                      const rutasActuales = Array.isArray(nuevoUsuario.rutas) ? nuevoUsuario.rutas : [];
                      // Al cambiar de departamento se descartan las rutas que ya no
                      // pertenecen a la zona elegida: si quedaran guardadas, el usuario
                      // seguiría viendo rutas de otro departamento (la app prioriza rutas).
                      setNuevoUsuario({
                        ...nuevoUsuario,
                        departamento: depto,
                        rutas: depto ? rutasActuales.filter(r => permitidas.includes(r)) : rutasActuales
                      });
                    }}
                  >
                    <option value="">— Sin departamento (no filtra por depto.) —</option>
                    {DEPARTAMENTOS_EL_SALVADOR.map(d => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>
                  <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                    Filtra el alcance territorial asignado al usuario.
                  </span>
                </div>

                <div className="form-group" style={{ marginBottom: 14 }}>
                  <label className="form-label">
                    Zona: Rutas de Distribución {nuevoUsuario.departamento && `(${nuevoUsuario.departamento})`}
                  </label>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {obtenerRutasPorDepartamento(nuevoUsuario.departamento).map(r => {
                      const activa = (nuevoUsuario.rutas || []).includes(r);
                      return (
                        <button
                          key={r}
                          type="button"
                          onClick={() => toggleRuta(r)}
                          style={{
                            padding: '6px 10px',
                            fontSize: 11.5,
                            borderRadius: 'var(--radius-sm)',
                            cursor: 'pointer',
                            border: `1px solid ${activa ? 'var(--color-accent)' : 'var(--color-border)'}`,
                            background: activa ? 'var(--color-accent-light)' : 'var(--color-bg-input)',
                            color: activa ? 'var(--color-accent)' : 'var(--color-text-secondary)',
                            fontWeight: activa ? 700 : 500,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4
                          }}
                        >
                          {activa && <TbCheck size={13} style={{ flexShrink: 0 }} />}
                          {r}
                        </button>
                      );
                    })}
                  </div>
                  <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                    {nuevoUsuario.departamento
                      ? `Rutas de ${nuevoUsuario.departamento}.`
                      : 'Seleccione un departamento para ver sus rutas.'}
                  </span>
                </div>

                <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
                  {usuarioEditando ? <TbCheck /> : <TbPlus />}
                  {usuarioEditando ? 'Guardar Cambios' : 'Registrar Personal'}
                </button>
                {usuarioEditando && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    style={{ width: '100%', marginTop: 8 }}
                    onClick={async () => {
                      if (sucioEdicionUsuario) {
                        const ok = await confirm({
                          title: '¿Cancelar la edición?',
                          message: AVISO_DATOS_SIN_GUARDAR,
                          confirmText: 'Sí, salir',
                          cancelText: 'Seguir aquí',
                        });
                        if (!ok) return;
                      }
                      handleCancelarEdicion();
                    }}
                  >
                    <TbX /> Cancelar Edición
                  </button>
                )}
              </form>
            </div>
          )}

          <div className="card">
            <div className="form-section-title" style={{ marginTop: 0 }}>
              <IconoMascara className="icon" src="/iconos/registro.png" size={16} /> Personal Registrado en Pan Sinaí ({usuariosFiltrados.length})
            </div>

            <div className="search-input-wrapper" style={{ marginBottom: 12 }}>
              <TbSearch className="search-icon" />
              <input
                type="text"
                className="form-input"
                placeholder="Buscar nombre, cargo o rol..."
                value={busquedaUsuario}
                onChange={e => setBusquedaUsuario(e.target.value)}
              />
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxHeight: 520, overflowY: 'auto', paddingRight: 4 }}>
              {usuariosFiltrados.length === 0 && (
                <div style={{ fontSize: 12.5, color: 'var(--color-text-muted)', padding: '10px 2px' }}>
                  Sin coincidencias para «{busquedaUsuario.trim()}».
                </div>
              )}
              {usuariosFiltrados.map(u => (
                <div
                  key={u.id}
                  className="user-item-card"
                >
                  <div style={{ flex: 1, minWidth: 0, opacity: u.activo === false ? 0.6 : 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: 14, color: 'var(--color-text-primary)', letterSpacing: '-0.01em' }}>
                        {u.nombre}
                      </strong>
                      <span className={`badge ${u.rol === 'admin' ? 'badge-role-admin' : u.rol === 'mecanico' ? 'badge-role-mecanico' : 'badge-role-default'}`} style={{ fontSize: 10, padding: '2px 8px' }}>
                        {u.rol.toUpperCase()}
                      </span>
                      {u.debeCambiarPassword && (
                        <span
                          className="badge badge-pausado"
                          style={{ fontSize: 9.5, padding: '2px 7px' }}
                          title="Se le reinició la contraseña: al ingresar deberá crear una nueva."
                        >
                          CAMBIO PENDIENTE
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--color-text-secondary)', marginTop: 2, fontWeight: 500 }}>
                      {u.cargo || 'Sin especialidad'}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--color-accent)', marginTop: 3, fontWeight: 600 }}>
                      <TbMapPin style={{ marginRight: 3, verticalAlign: -1 }} />Zona: {zonaTexto(u)}
                      {Array.isArray(u.rutas) && u.rutas.length > 0 && (
                        <span style={{ color: 'var(--color-text-muted)', fontWeight: 400 }}>
                          {' '}({u.rutas.length} ruta{u.rutas.length > 1 ? 's' : ''})
                        </span>
                      )}
                    </div>
                    {u.telefono && (
                      <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 2 }}>
                        <TbPhone style={{ marginRight: 4, verticalAlign: -1 }} /> {formatearTelefono(u.telefono)}
                      </div>
                    )}
                  </div>

                  <div className="btn-group" style={{ flexShrink: 0 }}>
                    <button
                      type="button"
                      className="btn-card-action"
                      disabled={u.activo === false}
                      onClick={() => handleReiniciarPassword(u)}
                      title={u.activo === false ? 'Usuario inactivo: reactívalo para poder gestionarlo' : 'Generar una contraseña temporal y exigir el cambio al ingresar'}
                    >
                      <TbRefresh size={13} /> Reiniciar
                    </button>
                    <button
                      type="button"
                      className="btn-card-action"
                      disabled={u.activo === false}
                      onClick={() => handleEditarUsuario(u)}
                      title={u.activo === false ? 'Usuario inactivo: reactívalo para poder gestionarlo' : 'Editar datos y zona'}
                    >
                      <TbPencil size={13} /> Editar
                    </button>
                    <button
                      type="button"
                      className={`btn-card-action ${u.activo === false ? 'btn-card-activar' : ''}`}
                      onClick={() => handleToggleEstado(u)}
                      title={u.activo === false ? 'Activar usuario' : 'Inactivar usuario'}
                    >
                      {u.activo === false ? 'Activar' : 'Inactivar'}
                    </button>
                    <button
                      type="button"
                      className="btn-card-action btn-card-danger"
                      disabled={u.activo === false}
                      onClick={() => handleEliminarUsuario(u.id, u.nombre)}
                      title={u.activo === false ? 'Usuario inactivo: reactívalo para poder gestionarlo' : 'Eliminar usuario del sistema'}
                    >
                      <TbTrash size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {!esPersonal && (
        <div>
          <div className="card" style={{ marginBottom: 20, background: 'linear-gradient(135deg, rgba(249,115,22,0.08), var(--color-bg-card))' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 14 }}>
              <div>
                <h3 style={{ fontSize: 17, fontWeight: 700 }}>Carga Masiva con Plantilla CSV / Excel</h3>
              </div>

              <div className="btn-group">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={handleDescargarPlantilla}
                >
                  <TbDownload /> Descargar Plantilla CSV
                </button>

                <input
                  type="file"
                  ref={fileInputRef}
                  accept=".csv,text/csv"
                  style={{ display: 'none' }}
                  onChange={handleSubirArchivoCSV}
                />
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <TbUpload /> Importar CSV de Flota
                </button>
              </div>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))', gap: 16 }}>
            {verFormVehiculo && (
              <div className="card">
                <div className="form-section-title" style={{ marginTop: 0 }}>
                  <IconoMascara className="icon" src="/iconos/taller-reparacion.png" size={16} /> Registrar Vehículo en Flota
                </div>
                <p style={{ fontSize: 12, color: 'var(--color-text-muted)', margin: '0 0 12px' }}>
                  Registro individual de nueva unidad en el inventario.
                </p>

                <ResumenErrores errores={erroresVehiculo} />

                <form onSubmit={handleCrearVehiculo} noValidate>
                  <div className="form-grid" style={{ gap: 10 }}>
                    <div className="form-group">
                      <label className="form-label">Placa <span className="label-required">*</span></label>
                      <input
                        type="text"
                        className={`form-input ${erroresVehiculo.placa ? 'is-invalid' : ''}`}
                        placeholder="Número de placa"
                        style={{ textTransform: 'uppercase', fontFamily: 'var(--font-mono)' }}
                        value={nuevoVehiculo.placa}
                        onChange={e => {
                          setNuevoVehiculo({ ...nuevoVehiculo, placa: normalizarPlaca(e.target.value) });
                          if (erroresVehiculo.placa) setErroresVehiculo({ ...erroresVehiculo, placa: null });
                        }}
                      />
                      {erroresVehiculo.placa && (
                        <span className="field-error"><TbAlertCircle size={13} /> {erroresVehiculo.placa}</span>
                      )}
                    </div>
                    <div className="form-group">
                      <label className="form-label">Marca <span className="label-required">*</span></label>
                      <input
                        type="text"
                        className={`form-input ${erroresVehiculo.marca ? 'is-invalid' : ''}`}
                        placeholder="Marca del fabricante"
                        value={nuevoVehiculo.marca}
                        onChange={e => {
                          setNuevoVehiculo({ ...nuevoVehiculo, marca: filtrarTexto(e.target.value) });
                          if (erroresVehiculo.marca) setErroresVehiculo({ ...erroresVehiculo, marca: null });
                        }}
                      />
                      {erroresVehiculo.marca && (
                        <span className="field-error"><TbAlertCircle size={13} /> {erroresVehiculo.marca}</span>
                      )}
                    </div>
                    <div className="form-group">
                      <label className="form-label">Modelo <span className="label-required">*</span></label>
                      <input
                        type="text"
                        className={`form-input ${erroresVehiculo.modelo ? 'is-invalid' : ''}`}
                        placeholder="Modelo de la unidad"
                        value={nuevoVehiculo.modelo}
                        onChange={e => {
                          setNuevoVehiculo({ ...nuevoVehiculo, modelo: filtrarAlfanumerico(e.target.value) });
                          if (erroresVehiculo.modelo) setErroresVehiculo({ ...erroresVehiculo, modelo: null });
                        }}
                      />
                      {erroresVehiculo.modelo && (
                        <span className="field-error"><TbAlertCircle size={13} /> {erroresVehiculo.modelo}</span>
                      )}
                    </div>
                    <div className="form-group">
                      <label className="form-label">No. Motor</label>
                      <input
                        type="text"
                        className="form-input"
                        placeholder="Número de motor"
                        value={nuevoVehiculo.numMotor}
                        onChange={e => setNuevoVehiculo({ ...nuevoVehiculo, numMotor: filtrarAlfanumerico(e.target.value) })}
                      />
                    </div>
                    <div className="form-group">
                      <label className="form-label">Número VIN</label>
                      <input
                        type="text"
                        className={`form-input ${erroresVehiculo.vin ? 'is-invalid' : ''}`}
                        maxLength={17}
                        placeholder="Número de chasis / VIN (17 caracteres)"
                        style={{ textTransform: 'uppercase', fontFamily: 'var(--font-mono)', fontSize: 13 }}
                        value={nuevoVehiculo.vin}
                        onChange={e => {
                          setNuevoVehiculo({ ...nuevoVehiculo, vin: filtrarVIN(e.target.value) });
                          if (erroresVehiculo.vin) setErroresVehiculo({ ...erroresVehiculo, vin: null });
                        }}
                      />
                      {erroresVehiculo.vin && (
                        <span className="field-error"><TbAlertCircle size={13} /> {erroresVehiculo.vin}</span>
                      )}
                    </div>
                    <div className="form-group">
                      <label className="form-label">Año</label>
                      <select
                        className={`form-input ${erroresVehiculo.anio ? 'is-invalid' : ''}`}
                        value={nuevoVehiculo.anio || ''}
                        onChange={e => {
                          setNuevoVehiculo({ ...nuevoVehiculo, anio: e.target.value });
                          if (erroresVehiculo.anio) setErroresVehiculo({ ...erroresVehiculo, anio: null });
                        }}
                      >
                        <option value="">— Seleccione el año —</option>
                        {opcionesCatalogo(ANIOS_VEHICULO, nuevoVehiculo.anio).map(a => (
                          <option key={a} value={a}>{a}</option>
                        ))}
                      </select>
                      {erroresVehiculo.anio && (
                        <span className="field-error"><TbAlertCircle size={13} /> {erroresVehiculo.anio}</span>
                      )}
                    </div>
                    <div className="form-group">
                      <label className="form-label">Conductor Habitual (motorista)</label>
                      <input
                        type="text"
                        className="form-input name-field"
                        value={nuevoVehiculo.conductorHabitual}
                        onChange={e => setNuevoVehiculo({
                          ...nuevoVehiculo,
                          conductorHabitual: filtrarTexto(e.target.value)
                        })}
                        list="lista-conductores-admin"
                        placeholder="Escriba el nombre del motorista"
                        autoComplete="name"
                      />
                      <datalist id="lista-conductores-admin">
                        {obtenerConductores().map(c => <option key={c} value={c} />)}
                      </datalist>
                    </div>
                    <div className="form-group">
                      <label className="form-label">Departamento / Ubicación</label>
                      <select
                        className="form-input"
                        value={nuevoVehiculo.departamento || ''}
                        onChange={e => {
                          const depto = e.target.value;
                          const permitidas = obtenerRutasPorDepartamento(depto);
                          // La ruta debe corresponder al departamento elegido: si no,
                          // se limpia para no dejar una asignación que no se muestra.
                          const rutaValida = depto && nuevoVehiculo.ruta && !permitidas.includes(nuevoVehiculo.ruta)
                            ? ''
                            : nuevoVehiculo.ruta;
                          setNuevoVehiculo({ ...nuevoVehiculo, departamento: depto, ruta: rutaValida });
                        }}
                      >
                        <option value="">— Seleccione el departamento —</option>
                        {opcionesCatalogo(DEPARTAMENTOS_EL_SALVADOR, nuevoVehiculo.departamento).map(d => (
                          <option key={d} value={d}>{d}</option>
                        ))}
                      </select>
                    </div>
                    <div className="form-group">
                      <label className="form-label">Ruta Asignada</label>
                      <select
                        className="form-input"
                        value={nuevoVehiculo.ruta || ''}
                        onChange={e => setNuevoVehiculo({ ...nuevoVehiculo, ruta: e.target.value })}
                      >
                        <option value="">— Seleccione la ruta —</option>
                        {opcionesCatalogo(obtenerRutasPorDepartamento(nuevoVehiculo.departamento), nuevoVehiculo.ruta).map(r => (
                          <option key={r} value={r}>{r}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div style={{ fontSize: 11.5, color: 'var(--color-text-muted)', marginTop: 8 }}>
                    El centro de costo se calcula desde el departamento:{' '}
                    <strong style={{ color: 'var(--color-accent)' }}>
                      {centroCostoPorDepartamento(nuevoVehiculo.departamento) || '—'}
                    </strong>
                  </div>

                  <button type="submit" className="btn btn-primary" style={{ width: '100%', marginTop: 14 }}>
                    <TbPlus /> Registrar Ingreso al Inventario
                  </button>
                </form>
              </div>
            )}

            <div className="card">
              <div className="form-section-title" style={{ marginTop: 0 }}>
                <IconoMascara className="icon" src="/iconos/taller-reparacion.png" size={16} /> Flota Registrada ({flotaFiltrada.length})
              </div>

              <div className="search-input-wrapper" style={{ marginBottom: 12 }}>
                <TbSearch className="search-icon" />
                <input
                  type="text"
                  className="form-input"
                  placeholder="Buscar placa, modelo o motorista..."
                  value={busquedaVehiculo}
                  onChange={e => setBusquedaVehiculo(e.target.value)}
                />
              </div>

              <div style={{ maxHeight: 460, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8, paddingRight: 4 }}>
                {flotaFiltrada.map(v => {
                  const estFotos = fotosEstado[normalizarPlaca(v.placa)] || {
                    completas: 0,
                    total: 4,
                    faltantes: ['frontal', 'lateralIzquierdo', 'lateralDerecho', 'trasera'],
                    completo: false
                  };
                  return (
                    <div
                      key={v.placa}
                      style={{
                        padding: '9px 12px',
                        background: 'var(--color-bg-input)',
                        borderRadius: 'var(--radius-sm)',
                        border: '1px solid var(--color-border)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8
                      }}
                    >
                      <div>
                        <div style={{ fontSize: 14, fontWeight: 700, fontFamily: 'var(--font-mono)', color: 'var(--color-accent)' }}>
                          {v.placa}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--color-text-primary)' }}>
                          {v.marca} {v.modelo} {v.anio ? `(${v.anio})` : ''}
                        </div>
                        <div style={{ fontSize: 10.5, color: 'var(--color-text-muted)', marginTop: 1 }}>
                          Conductor: <strong>{v.conductorHabitual || 'No asignado'}</strong> • Motor: {v.numMotor || 'S/N'} • VIN: {v.vin || 'S/N'}
                        </div>
                        <div style={{ fontSize: 10.5, color: 'var(--color-text-secondary)', marginTop: 3, display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                          <span style={{ fontStyle: 'italic' }}>{v.ruta || 'Sin ruta asignada'}</span>
                          <span className="tech-tag" style={{ fontSize: 9.5 }}>
                            {v.departamento || '—'}
                          </span>
                          <span className="badge badge-info" style={{ fontSize: 9, padding: '2px 6px' }}>
                            {v.centroCosto || centroCostoPorDepartamento(v.departamento) || 'S/CENTRO'}
                          </span>
                        </div>
                        <div style={{ fontSize: 10.5, marginTop: 4, display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                          <span
                            className={`badge ${estFotos?.completo ? 'badge-finalizado' : 'badge-info'}`}
                            style={{ fontSize: 9, padding: '2px 6px' }}
                            title="Base fotográfica: los 4 costados. Se completa cuando la unidad ingresa al taller."
                          >
                            <IconoMascara src="/iconos/camara-fotografica.png" size={11} estilo={{ verticalAlign: '-1.5px', marginRight: 4 }} />
                            {estFotos.completas}/{estFotos.total} fotos
                          </span>
                        </div>
                      </div>

                      <div className="btn-group">
                        <Link
                          to={`/admin/vehiculos/${encodeURIComponent(v.placa)}`}
                          className="btn btn-sm btn-primary"
                          title="Abrir la ficha completa: datos, motorista y sus 4 fotos"
                          style={{ padding: '3px 8px', fontSize: 11, textDecoration: 'none' }}
                        >
                          <TbTruck size={12} /> Ficha
                        </Link>
                        <button
                          type="button"
                          className="btn btn-sm btn-secondary"
                          onClick={() => {
                            const obj = { ...v, centroCosto: v.centroCosto || centroCostoPorDepartamento(v.departamento) || '' };
                            setAsignacionVehiculo(obj);
                            setAsignacionBase({ ...obj });
                          }}
                          title="Cambiar ruta, ubicación y centro de costo (reubicación de la unidad)"
                          style={{ padding: '3px 8px', fontSize: 11 }}
                        >
                          <TbPencil size={12} /> Asignación
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-secondary"
                          onClick={() => abrirQr(v)}
                          title="Generar e imprimir código QR para unidad"
                          style={{ padding: '3px 8px', fontSize: 11 }}
                        >
                          <TbPrinter size={12} /> QR
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-danger btn-icon"
                          onClick={() => handleEliminarVehiculo(v.placa)}
                          title="Dar de baja del inventario (venta u otro motivo)"
                          style={{ padding: '3px 7px' }}
                        >
                          <TbTrash size={12} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {asignacionVehiculo && (
        <ModalPortal>
          <div className="modal-overlay" onClick={cerrarAsignacion}>
            <div className="modal" style={{ maxWidth: 560 }} onClick={e => e.stopPropagation()}>
              <div className="modal-header">
                <h3 className="modal-title">
                  Asignación de Unidad • <span style={{ fontFamily: 'var(--font-mono)' }}>{asignacionVehiculo.placa}</span>
                </h3>
                <button className="modal-close" onClick={cerrarAsignacion}><TbX /></button>
              </div>
              <div className="modal-body">
                <p style={{ fontSize: 12.5, color: 'var(--color-text-muted)', marginBottom: 14 }}>
                  Actualice la ruta y ubicación asignada. El centro de costo se vinculará a los registros operativos.
                </p>

                <form onSubmit={handleGuardarAsignacion}>
                  <div className="form-grid" style={{ gap: 12 }}>
                    <div className="form-group">
                      <label className="form-label">Ruta Asignada</label>
                      <select
                        className="form-input"
                        value={asignacionVehiculo.ruta || ''}
                        onChange={e => setAsignacionVehiculo({ ...asignacionVehiculo, ruta: e.target.value })}
                      >
                        <option value="">— Seleccione la ruta —</option>
                        {opcionesCatalogo(obtenerRutasPorDepartamento(asignacionVehiculo.departamento), asignacionVehiculo.ruta).map(r => (
                          <option key={r} value={r}>{r}</option>
                        ))}
                      </select>
                    </div>

                    <div className="form-group">
                      <label className="form-label">Departamento / Ubicación</label>
                      <select
                        className="form-input"
                        value={asignacionVehiculo.departamento || ''}
                        onChange={e => {
                          const depto = e.target.value;
                          const permitidas = obtenerRutasPorDepartamento(depto);
                          const rutaValida = depto && asignacionVehiculo.ruta && !permitidas.includes(asignacionVehiculo.ruta)
                            ? ''
                            : asignacionVehiculo.ruta;
                          setAsignacionVehiculo({
                            ...asignacionVehiculo,
                            departamento: depto,
                            ruta: rutaValida,
                            centroCosto: centroCostoPorDepartamento(depto)
                          });
                        }}
                      >
                        <option value="">— Seleccione el departamento —</option>
                        {opcionesCatalogo(DEPARTAMENTOS_EL_SALVADOR, asignacionVehiculo.departamento).map(d => (
                          <option key={d} value={d}>{d}</option>
                        ))}
                      </select>
                    </div>

                    <div className="form-group">
                      <label className="form-label">Centro de Costo</label>
                      <select
                        className="form-input"
                        style={{ textTransform: 'uppercase', fontFamily: 'var(--font-mono)' }}
                        value={asignacionVehiculo.centroCosto || ''}
                        onChange={e => setAsignacionVehiculo({ ...asignacionVehiculo, centroCosto: e.target.value })}
                      >
                        <option value="">— Derivado del departamento —</option>
                        {opcionesCatalogo(CENTROS_COSTO, asignacionVehiculo.centroCosto).map(c => (
                          <option key={c} value={c}>{c}</option>
                        ))}
                      </select>
                      <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 4 }}>
                        Centro de costo sugerido:{' '}
                        <strong>{centroCostoPorDepartamento(asignacionVehiculo.departamento) || '—'}</strong>
                      </div>
                    </div>
                  </div>

                  <div className="modal-form-acciones" style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 18, flexWrap: 'wrap' }}>
                    <button type="button" className="btn btn-secondary" onClick={cerrarAsignacion}>
                      Cancelar
                    </button>
                    <button type="submit" className="btn btn-primary">
                      <TbCheck /> Guardar Asignación
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}

      {qrModalVehiculo && (
        <ModalPortal>
          <div className="modal-overlay qr-print-parent" onClick={() => setQrModalVehiculo(null)}>
            <div className="modal" style={{ maxWidth: 420, textAlign: 'center' }} onClick={e => e.stopPropagation()}>
              <div className="modal-header">
                <h3 className="modal-title">Código QR del Vehículo</h3>
                <button className="modal-close" onClick={() => setQrModalVehiculo(null)}><TbX /></button>
              </div>
              <div className="modal-body">
                <div style={{ fontSize: 24, fontWeight: 800, fontFamily: 'var(--font-mono)', color: 'var(--color-accent)' }}>
                  {qrModalVehiculo.placa}
                </div>
                <div style={{ fontSize: 14, color: 'var(--color-text-secondary)', marginBottom: 20 }}>
                  {qrModalVehiculo.marca} {qrModalVehiculo.modelo} • Pan Sinaí
                </div>

                <div style={{
                  background: '#fff',
                  padding: 16,
                  display: 'inline-block',
                  borderRadius: 'var(--radius-md)',
                  boxShadow: 'var(--shadow-md)',
                  marginBottom: 20
                }}>
                  {qrImagen ? (
                    <img
                      src={qrImagen}
                      alt={`QR de ${qrModalVehiculo.placa}`}
                      style={{ width: 180, height: 180, display: 'block' }}
                    />
                  ) : (
                    <div style={{
                      width: 180,
                      height: 180,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: 'var(--color-text-muted)',
                      fontSize: 12,
                      margin: '0 auto'
                    }}>
                      {qrError || 'Generando código…'}
                    </div>
                  )}
                </div>

                <p style={{ fontSize: 12, color: 'var(--color-text-muted)', marginBottom: 20 }}>
                  Coloque este código QR en la unidad para agilizar la identificación y recepción en taller.
                </p>

                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ width: '100%' }}
                  onClick={() => window.print()}
                >
                  <TbPrinter /> Imprimir Etiqueta QR
                </button>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}

      {reinicioPassword && (
        <ModalPortal>
          {/* P1: modal impeditivo. No se cierra con clic en el fondo, con la X
              ni con Escape: sólo con el botón, y sólo tras confirmar que la
              contraseña ya fue entregada. Antes se cerraba con cualquier clic
              fuera y el administrador perdía la clave en segundos. */}
          <div className="modal-overlay" style={{ cursor: 'default' }}>
            <div
              className="modal"
              style={{ maxWidth: 470 }}
              role="dialog"
              aria-modal="true"
              aria-labelledby="titulo-contrasena-temporal"
              onClick={e => e.stopPropagation()}
            >
              <div className="modal-header">
                <h3
                  id="titulo-contrasena-temporal"
                  className="modal-title"
                  style={{ display: 'flex', alignItems: 'center', gap: 8 }}
                >
                  <TbLock /> Contraseña temporal
                </h3>
              </div>

              <div className="modal-body">
                <p style={{ fontSize: 13, color: 'var(--color-text-secondary)', margin: '0 0 14px', lineHeight: 1.55 }}>
                  Entrega esta contraseña en mano a <strong>{reinicioPassword.usuario.nombre}</strong>.
                  Su contraseña anterior ya no funciona.
                </p>

                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '12px 14px',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--color-border-active)',
                  background: 'var(--color-bg-input)',
                  marginBottom: 14
                }}>
                  <code style={{
                    flex: 1,
                    fontSize: 18,
                    fontWeight: 800,
                    letterSpacing: 1.5,
                    fontFamily: 'var(--font-mono)',
                    color: 'var(--color-accent)',
                    userSelect: 'all',
                    wordBreak: 'break-all',
                    /* Texto real: la clave tiene mayúsculas y minúsculas y
                       debe verse tal cual para poder escribirla al iniciar. */
                    textTransform: 'none'
                  }}>
                    {reinicioPassword.temporal}
                  </code>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={copiarPasswordTemporal}>
                    Copiar
                  </button>
                </div>

                <div style={{
                  padding: '10px 12px',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid rgba(234, 179, 8, 0.45)',
                  background: 'rgba(234, 179, 8, 0.10)',
                  fontSize: 12,
                  color: 'var(--color-text-secondary)',
                  lineHeight: 1.55,
                  marginBottom: 4
                }}>
                  <TbAlertCircle size={14} style={{ color: '#e6b800', verticalAlign: -2, marginRight: 4 }} />
                  Esta contraseña se muestra <strong>una sola vez</strong> y no queda guardada en el historial.
                  Al ingresar, el sistema le exigirá crear una nueva (mínimo 8 caracteres, una mayúscula y un carácter especial).
                </div>
                <label
                  htmlFor="confirmar-entrega-contrasena"
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 10,
                    padding: '11px 13px',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--color-border)',
                    background: 'var(--color-bg-input)',
                    fontSize: 12.5,
                    lineHeight: 1.5,
                    color: 'var(--color-text-secondary)',
                    cursor: 'pointer',
                    marginTop: 14
                  }}
                >
                  <input
                    id="confirmar-entrega-contrasena"
                    type="checkbox"
                    checked={reinicioPassword.confirmada}
                    onChange={(e) =>
                      setReinicioPassword((p) => (p ? { ...p, confirmada: e.target.checked } : p))
                    }
                    style={{ accentColor: 'var(--color-accent)', marginTop: 2, flexShrink: 0 }}
                  />
                  <span>
                    Confirmo que <strong>ya le entregué la contraseña</strong> a{' '}
                    {reinicioPassword.usuario.nombre} y que la anotó correctamente.
                  </span>
                </label>
              </div>

              <div className="modal-footer">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!reinicioPassword.confirmada}
                  style={!reinicioPassword.confirmada ? { opacity: 0.55, cursor: 'not-allowed' } : undefined}
                  onClick={() => setReinicioPassword(null)}
                >
                  <TbCheck /> Hecho, cerrar
                </button>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}
    </div>
  );
}
