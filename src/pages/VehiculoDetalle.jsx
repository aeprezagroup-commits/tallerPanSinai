import { useState, useEffect, useRef } from 'react';
import { normalizarPlaca } from '../utils/placas';
import { filtrarVIN, validarVIN, filtrarTexto, filtrarAlfanumerico } from '../utils/formato';
import { useParams, useNavigate, Link } from 'react-router-dom';
import {
  TbArrowLeft,
  TbPencil,
  TbDeviceFloppy,
  TbX,
  TbTrash,
  TbAlertCircle,
  TbUpload,
  TbTruck,
  TbPrinter,
} from '../icons';
import ResumenErrores from '../components/ResumenErrores';
import {
  obtenerFlotaVehiculos, actualizarVehiculoCatalogo, eliminarVehiculoCatalogo,
  DEPARTAMENTOS_EL_SALVADOR, centroCostoPorDepartamento,
  opcionesCatalogo, ANIOS_VEHICULO, obtenerConductores, obtenerRutasPorDepartamento,
} from '../services/vehiculosService';
import {
  suscribirFotosBase, guardarFotosBase, eliminarFotosVehiculo
} from '../services/fotosVehiculoService';
import { useToast } from '../components/ToastContext';
import { useAuth } from '../context/AuthContext';
import IconoMascara from '../components/IconoMascara';
import Foto from '../components/Foto';
import VisorFoto from '../components/VisorFoto';
import { hashArchivo, ladoRepetido, mensajeParaOperario } from '../utils/integridadFotos';
import { archivoAJPEG, esFotoHeic, detalleFoto } from '../utils/imagenUtils';
import { reintentarLogo } from '../utils/logoSinai';
import useDatosSinGuardar, { AVISO_DATOS_SIN_GUARDAR } from '../hooks/useDatosSinGuardar';
import CameraModal from '../components/CameraModal';

const LADOS_FICHA = [
  { key: 'frontal', num: '1', label: 'Frontal' },
  { key: 'lateralIzquierdo', num: '2', label: 'Lateral Izquierdo' },
  { key: 'lateralDerecho', num: '3', label: 'Lateral Derecho' },
  { key: 'trasera', num: '4', label: 'Trasera' },
];

const FORM_VACIO = {
  marca: '',
  modelo: '',
  tipo: '',
  anio: '',
  numMotor: '',
  vin: '',
  conductorHabitual: '',
  departamento: '',
  ruta: '',
  centroCosto: '',
  observaciones: '',
};

const Dato = ({ label, valor, ancho }) => (
  <div style={{ minWidth: ancho || 0 }}>
    <div style={{ fontSize: 10.5, letterSpacing: 1.1, fontWeight: 800, textTransform: 'uppercase', color: 'var(--color-text-muted)' }}>
      {label}
    </div>
    <div style={{ fontSize: 14, fontWeight: 650, marginTop: 3, color: 'var(--color-text)', wordBreak: 'break-word' }}>
      {valor || '—'}
    </div>
  </div>
);

const Campo = ({ id, label, children, error }) => (
  <div className="form-group" style={{ marginBottom: 12 }}>
    <label htmlFor={id} style={{ fontSize: 11.5, fontWeight: 800, textTransform: 'uppercase', letterSpacing: 0.7 }}>
      {label}
    </label>
    {children}
    {error && (
      <div style={{ color: '#e05a5a', fontSize: 11.5, marginTop: 4 }}>{error}</div>
    )}
  </div>
);

export default function VehiculoDetalle() {
  const { placa } = useParams();
  const navigate = useNavigate();
  const { addToast, confirm } = useToast();
  const { currentUser } = useAuth();

  const [vehiculo, setVehiculo] = useState(null);
  const [noExiste, setNoExiste] = useState(false);
  const [form, setForm] = useState(FORM_VACIO);
  const [editando, setEditando] = useState(false);
  const [errores, setErrores] = useState({});
  const [guardando, setGuardando] = useState(false);

  const [fotos, setFotos] = useState({});
  // Mientras la base fotográfica se descarga no deben verse "Falta costado"
  // ni "0/4 fotos": son falsos negativos en conexiones lentas.
  const [cargandoFotos, setCargandoFotos] = useState(true);
  // Placa a la que corresponden las fotos en pantalla: al cambiar de unidad se
  // limpian DURANTE el render (patrón de estado derivado) y no dentro de un
  // effect, que dispara un render extra en cascada.
  const [fotosPlaca, setFotosPlaca] = useState(placa);
  const [actualizandoLado, setActualizandoLado] = useState('');
  const [textoProceso, setTextoProceso] = useState('Procesando…');
  const fotoInputRef = useRef(null);
  const ladoPendienteRef = useRef('');
  const [visor, setVisor] = useState(null);
  const [camaraLado, setCamaraLado] = useState('');
  const [fechaImpresion] = useState(() => new Date().toLocaleDateString('es-SV'));

  const fichaEditada = editando && vehiculo
    ? Object.keys(FORM_VACIO).some(
      k => JSON.stringify(form[k] ?? '') !== JSON.stringify(vehiculo[k] ?? '')
    )
    : false;
  useDatosSinGuardar(fichaEditada, confirm);

  const [placaVista, setPlacaVista] = useState(null);

  if (placaVista !== placa) {
    setPlacaVista(placa);
    const flota = obtenerFlotaVehiculos();
    const v = flota.find(
      x => normalizarPlaca(x.placa) === normalizarPlaca(placa)
    );
    if (!v) {
      setNoExiste(true);
    } else {
      setVehiculo(v);
      setForm({ ...FORM_VACIO, ...v, placa: v.placa });
      setNoExiste(false);
    }
  }

  // Al cambiar de placa, las fotos (y los hashes) del vehículo anterior no
  // deben seguir en pantalla ni alimentar el chequeo de duplicados del nuevo.
  if (fotosPlaca !== placa) {
    setFotosPlaca(placa);
    setFotos({});
    setCargandoFotos(true);
  }

  useEffect(() => {
    // Pinta al instante con lo último visto (memoria/espejo local) y revalida
    // con Firestore en segundo plano; si el registro cambia, vuelve a avisar.
    // Si no hay nada y la red falla, el servicio limpia el estado para no
    // dejar el esqueleto girando para siempre.
    return suscribirFotosBase(placa, (b) => {
      setFotos(b || {});
      setCargandoFotos(false);
    });
  }, [placa]);

  const setCampo = (campo, valor) => {
    setForm(prev => {
      const sig = { ...prev, [campo]: valor };
      if (campo === 'departamento' && !prev.centroCosto) {
        sig.centroCosto = centroCostoPorDepartamento(valor) || '';
      }
      return sig;
    });
  };

  const fotosLlenas = LADOS_FICHA.filter(l => Boolean(fotos[l.key])).length;
  const faltantesFotos = LADOS_FICHA.filter(l => !fotos[l.key]).map(l => l.label);
  const estadoFotos = {
    total: 4,
    completas: fotosLlenas,
    faltantes: faltantesFotos,
    completo: fotosLlenas === 4,
  };

  const handleGuardar = async e => {
    e.preventDefault();
    const err = {};
    if (!form.marca || form.marca.trim().length < 2) {
      err.marca = 'La marca es obligatoria (mínimo 2 letras).';
    }
    if (!form.modelo || !form.modelo.trim()) {
      err.modelo = 'El modelo es obligatorio.';
    }
    if (form.anio && !/^\d{4}$/.test(String(form.anio).trim())) {
      err.anio = 'El año debe ser un año válido de 4 dígitos.';
    }
    const errorVin = validarVIN(form.vin);
    if (errorVin) {
      err.vin = errorVin;
    }
    setErrores(err);
    if (Object.keys(err).length > 0) {
      addToast('Revisa los campos marcados antes de guardar.', 'error');
      return;
    }

    const confirmado = await confirm({
      title: '¿Guardar cambios de la ficha?',
      message: `Se guardarán los datos técnicos de ${vehiculo.placa}.`,
      confirmText: 'Sí, guardar cambios',
      cancelText: 'Cancelar',
      danger: false
    });
    if (!confirmado) return;

    setGuardando(true);
    try {
      actualizarVehiculoCatalogo(vehiculo.placa, form);
      const actualizado = obtenerFlotaVehiculos()
        .find(v => v.placa === vehiculo.placa);
      setVehiculo(actualizado);
      setForm({ ...FORM_VACIO, ...actualizado, placa: actualizado.placa });
      setEditando(false);
      addToast(`Ficha de ${actualizado.placa} actualizada.`, 'success');
    } catch (e2) {
      addToast(e2.message || 'No se pudo actualizar la ficha.', 'error');
    } finally {
      setGuardando(false);
    }
  };

  const pedirFoto = (lado, desdeCamara = false) => {
    ladoPendienteRef.current = lado;
    if (fotoInputRef.current) {
      const inp = fotoInputRef.current;
      inp.value = '';
      if (desdeCamara) inp.setAttribute('capture', 'environment');
      else inp.removeAttribute('capture');
      inp.click();
    }
  };

  const procesarFoto = async (lado, archivo) => {
    if (!archivo || !lado) return;

    // Se marca el costado como ocupado desde el primer instante: decodificar
    // una foto de alta resolución (o convertir un HEIC) puede tardar varios
    // segundos en el celular y, sin este estado, el costado no respondía.
    setActualizandoLado(lado);
    setTextoProceso('Procesando…');
    try {
      // Si el celular guarda en HEIC, la conversión es lo que más tarda:
      // se avisa en la tarjeta para que no parezca que no pasó nada.
      if (await esFotoHeic(archivo)) setTextoProceso('Convirtiendo HEIC…');
      let archivoJPEG;
      try {
        archivoJPEG = await archivoAJPEG(archivo);
      } catch (err) {
        console.error(err);
        addToast(
          mensajeParaOperario(
            err,
            `No se pudo procesar la imagen seleccionada (${detalleFoto(archivo)}). Intente con otra foto.`,
          ),
          'error',
        );
        return;
      }

      const etiqueta = LADOS_FICHA.find(l => l.key === lado)?.label || lado;

      let hash = '';
      try {
        hash = await hashArchivo(archivoJPEG);
      } catch {
        hash = '';
      }
      const repetidaEn = ladoRepetido(hash, fotos.hashes, lado);
      if (repetidaEn) {
        const etiquetaRepetida =
          LADOS_FICHA.find((l) => l.key === repetidaEn)?.label || repetidaEn;
        addToast(
          `Esta imagen ya está en ${etiquetaRepetida}: cada costado necesita la suya.`,
          'error',
        );
        return;
      }

      if (fotos[lado]) {
        const ok = await confirm({
          title: `¿Reemplazar ${etiqueta.toLowerCase()}?`,
          message: 'La foto actual será reemplazada por la nueva. La unidad siempre tendrá 4 fotos.',
          confirmText: 'Sí, reemplazar',
          cancelText: 'Cancelar',
        });
        if (!ok) return;
      }

      try {
        const cambios = { [lado]: archivoJPEG };
        if (hash) cambios.hashes = { [lado]: hash };
        const res = await guardarFotosBase(vehiculo.placa, cambios, currentUser);
        setFotos(res?.registro || {});
        if (res?.errores?.length) {
          addToast(
            `No se pudo guardar la foto: ${res.errores.join(', ')}. Se conservó la foto anterior.`,
            'error',
            7000
          );
        } else if (res?.guardadoEnNube === false) {
          addToast(
            `La foto se guardó sólo en este dispositivo (${res.motivoNube || 'no se pudo guardar en la nube'}): no quedará visible para los demás.`,
            'warning',
            8000
          );
        } else {
          addToast(`Foto ${etiqueta} de ${vehiculo.placa} actualizada.`, 'success');
        }
      } catch (e2) {
        addToast(e2.message || 'No se pudo guardar la foto.', 'error');
      }
    } catch (err) {
      // Última red: cualquier fallo inesperado tiene que verse, nunca quedar
      // en silencio (el costado se quedaría sin respuesta para el operario).
      console.error(err);
      addToast(`No se pudo procesar la imagen seleccionada (${detalleFoto(archivo)}). Intente con otra foto.`, 'error');
    } finally {
      setActualizandoLado('');
      ladoPendienteRef.current = '';
      if (fotoInputRef.current) fotoInputRef.current.value = '';
    }
  };

  const handleFotoCargada = e => {
    const input = e.target;
    const archivo = input.files && input.files[0];
    const lado = ladoPendienteRef.current;
    if (!archivo) {
      // Selector cancelado por el usuario: no hay nada que avisar.
      input.value = '';
      return;
    }
    if (!lado) {
      input.value = '';
      addToast('No se pudo identificar el costado. Vuelve a tocar "Subir".', 'warning');
      return;
    }
    procesarFoto(lado, archivo).catch(err => {
      console.error(err);
      addToast(`No se pudo procesar la imagen seleccionada (${detalleFoto(archivo)}). Intente con otra foto.`, 'error');
    });
  };

  const eliminarFotoLado = async (lado) => {
    const etiqueta = LADOS_FICHA.find(l => l.key === lado)?.label || lado;
    const ok = await confirm({
      title: `¿Eliminar la foto de ${etiqueta.toLowerCase()}?`,
      message: `Se eliminará la foto de ${etiqueta.toLowerCase()} (${vehiculo.placa}). No se puede deshacer.`,
      confirmText: 'Sí, eliminar',
      cancelText: 'Cancelar',
      danger: true,
    });
    if (!ok) return;

    setActualizandoLado(lado);
    try {
      const res = await guardarFotosBase(vehiculo.placa, { [lado]: '' }, currentUser);
      setFotos(res?.registro || {});
      if (res?.guardadoEnNube === false) {
        addToast(
          `La foto se quitó sólo en este dispositivo (${res.motivoNube || 'no se pudo guardar en la nube'}): seguirá visible para los demás.`,
          'warning',
          8000
        );
      } else {
        addToast(`Foto ${etiqueta} de ${vehiculo.placa} eliminada.`, 'success');
      }
    } catch (e2) {
      addToast(e2.message || 'No se pudo eliminar la foto.', 'error');
    } finally {
      setActualizandoLado('');
    }
  };

  const handleBaja = async () => {
    const motivo = await confirm({
      title: '¿Dar de baja esta unidad?',
      message: `Se retirará ${vehiculo.placa} del catálogo y se borrarán sus 4 fotos. No se puede deshacer.`,
      confirmText: 'Sí, dar de baja',
      cancelText: 'Cancelar',
      danger: true,
      input: {
        label: 'Justificación de la baja *',
        placeholder: 'Motivo de la baja (ej. Unidad vendida, fuera de servicio, reemplazo...)...',
        minLength: 10,
        rows: 3
      },
    });
    if (!motivo) return;

    // El borrado de fotos puede rechazar (red/permisos): antes un `catch {}`
    // vacío seguido del toast de éxito afirmaba exactamente lo contrario, y la
    // unidad salía del catálogo con sus fotos huérfanas sin que nadie lo viera.
    let fotosBorradas = true;
    try {
      await eliminarFotosVehiculo(vehiculo.placa);
    } catch (e) {
      fotosBorradas = false;
      console.warn('No se pudieron eliminar las fotos de la unidad:', e);
    }
    eliminarVehiculoCatalogo(vehiculo.placa, motivo);
    addToast(
      fotosBorradas
        ? `Unidad ${vehiculo.placa} dada de baja y sus fotos eliminadas.`
        : `Unidad ${vehiculo.placa} dada de baja, pero no se pudieron eliminar sus fotos.`,
      fotosBorradas ? 'success' : 'warning'
    );
    navigate('/admin/vehiculos');
  };

  if (noExiste) {
    return (
      <div className="content-wrapper">
        <div className="card" style={{ maxWidth: 520, margin: '48px auto', textAlign: 'center' }}>
          <TbTruck size={44} style={{ color: 'var(--color-text-muted)', opacity: 0.45 }} />
          <h2 style={{ margin: '12px 0 6px' }}>Unidad no encontrada</h2>
          <p style={{ color: 'var(--color-text-secondary)', fontSize: 14 }}>
            La placa <strong>{placa}</strong> no está en el catálogo de flota activo.
          </p>
          <Link to="/admin/vehiculos" className="btn btn-secondary" style={{ marginTop: 10 }}>
            <TbArrowLeft /> Volver a Vehículos
          </Link>
        </div>
      </div>
    );
  }

  if (!vehiculo) {
    return <div className="content-wrapper"><p style={{ color: 'var(--color-text-secondary)' }}>Cargando ficha…</p></div>;
  }

  return (
    <div className="content-wrapper ficha-print-area">
      <div className="ficha-print-header print-only">
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <img
            src="/logo-sinai.png"
            alt="Logo Pan Sinaí"
            onError={reintentarLogo}
            style={{ width: 64, height: 64, objectFit: 'contain' }}
          />
          <div>
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 900, color: '#000' }}>
              PAN SINAÍ S.A. DE C.V.
            </h2>
            <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--color-accent)', textTransform: 'uppercase' }}>
              FICHA TÉCNICA VEHICULAR & INSPECCIÓN PERIMETRAL 360°
            </div>
            <div style={{ fontSize: 11, color: '#666' }}>
              Control oficial de flota · Taller Central Pan Sinaí
            </div>
          </div>
        </div>
        <div style={{ textAlign: 'right', fontFamily: 'monospace', fontSize: 11, color: '#444' }}>
          <div><strong>PLACA: {vehiculo.placa}</strong></div>
          <div>FECHA: {fechaImpresion}</div>
        </div>
      </div>

      <input
        ref={fotoInputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={handleFotoCargada}
      />

      <CameraModal
        isOpen={Boolean(camaraLado)}
        onClose={() => setCamaraLado('')}
        onFoto={archivo => procesarFoto(camaraLado, archivo)}
      />

      <div style={{
        display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'flex-start',
        justifyContent: 'space-between', marginBottom: 20,
      }}>
        <div style={{ minWidth: 0 }}>
          <Link to="/admin/vehiculos" className="no-print" style={{
            display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5,
            fontWeight: 750, color: 'var(--color-accent)', textDecoration: 'none', marginBottom: 8,
          }}>
            <TbArrowLeft size={15} /> Volver al listado
          </Link>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            {fotos.frontal ? (
              <button
                type="button"
                onClick={() => setVisor({ src: fotos.frontal, titulo: `Foto frontal — ${vehiculo.placa}` })}
                title="Ver foto frontal en grande"
                aria-label={`Ver foto frontal de ${vehiculo.placa} en grande`}
                style={{
                  width: 64, height: 64, padding: 0, flexShrink: 0,
                  borderRadius: 12, overflow: 'hidden', cursor: 'zoom-in',
                  border: '2px solid rgba(20,148,68,0.45)',
                  background: '#000', boxShadow: '0 4px 12px rgba(0,0,0,0.18)',
                }}
              >
                {/* eager: la ficha se imprime y una foto con lazy podría
                    seguir sin cargar al momento de imprimir. */}
                <Foto
                  src={fotos.frontal}
                  alt={`Foto frontal de ${vehiculo.placa}`}
                  carga="eager"
                  style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                />
              </button>
            ) : cargandoFotos ? (
              <div
                className="foto-carga foto-carga--esperando"
                aria-hidden="true"
                style={{ width: 64, height: 64, flexShrink: 0, borderRadius: 12, border: '2px solid var(--color-border)' }}
              />
            ) : (
              <div style={{
                width: 44, height: 44, borderRadius: 10, flexShrink: 0,
                background: 'linear-gradient(135deg, var(--brand-green), #127a44)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                <TbTruck size={24} color="#fff" />
              </div>
            )}
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 11.5, letterSpacing: 1.6, fontWeight: 850, textTransform: 'uppercase', color: 'var(--color-text-muted)' }}>
                {vehiculo.tipo || 'Unidad de flota'}
              </div>
              <h1 style={{ fontSize: 25, fontWeight: 850, letterSpacing: -0.7, margin: '2px 0 0', wordBreak: 'break-word' }}>
                {vehiculo.placa}
              </h1>
              <div style={{ fontSize: 13.5, color: 'var(--color-text-secondary)', fontWeight: 600 }}>
                {[vehiculo.marca, vehiculo.modelo, vehiculo.anio].filter(Boolean).join(' · ')}
              </div>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <span style={{
            display: 'inline-flex', alignItems: 'center', gap: 6,
            padding: '7px 13px', borderRadius: 20, fontSize: 12, fontWeight: 800,
            background: estadoFotos.completo ? 'rgba(20,148,68,0.14)' : 'rgba(134,153,46,0.11)',
            color: estadoFotos.completo ? 'var(--color-finalizado)' : 'var(--color-accent)',
            border: `1px solid ${estadoFotos.completo ? 'rgba(20,148,68,0.4)' : 'rgba(134,153,46,0.35)'}`,
          }}>
            <IconoMascara src="/iconos/camara-fotografica.png" size={14} />
            {cargandoFotos ? 'Cargando fotos…' : `${estadoFotos.completas}/4 fotos`}
          </span>

          {editando ? (
            <>
              <button type="button" className="btn btn-primary" onClick={handleGuardar} disabled={guardando}>
                <TbDeviceFloppy /> {guardando ? 'Guardando…' : 'Guardar Ficha'}
              </button>
              <button type="button" className="btn btn-secondary" onClick={async () => {
                if (fichaEditada) {
                  const ok = await confirm({
                    title: '¿Cancelar los cambios?',
                    message: AVISO_DATOS_SIN_GUARDAR,
                    confirmText: 'Sí, salir',
                    cancelText: 'Seguir editando',
                  });
                  if (!ok) return;
                }
                setEditando(false);
                setErrores({});
                setForm({ ...FORM_VACIO, ...vehiculo, placa: vehiculo.placa });
              }}>
                <TbX /> Cancelar
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => window.print()}
                title="Imprimir la ficha técnica de la unidad con su base fotográfica"
              >
                <TbPrinter /> Imprimir Ficha
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => setEditando(true)}>
                <TbPencil /> Editar Ficha
              </button>
            </>
          )}
        </div>
      </div>

      <div className="card" style={{ marginBottom: 20 }}>
        <div className="form-section-title" style={{ marginTop: 0 }}>
          <IconoMascara className="icon" src="/iconos/taller-reparacion.png" size={16} /> Datos de la Unidad
        </div>

        {editando ? (
          <form onSubmit={handleGuardar} style={{ marginTop: 14 }}>
            <ResumenErrores errores={errores} />
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(210px, 100%), 1fr))', gap: '0 14px' }}>
              <Campo id="f-marca" label="Marca *" error={errores.marca}>
                <input id="f-marca" className="form-input" value={form.marca}
                  onChange={e => setCampo('marca', filtrarTexto(e.target.value))} placeholder="Marca del fabricante" />
              </Campo>
              <Campo id="f-modelo" label="Modelo *" error={errores.modelo}>
                <input id="f-modelo" className="form-input" value={form.modelo}
                  onChange={e => setCampo('modelo', filtrarAlfanumerico(e.target.value))} placeholder="Modelo de la unidad" />
              </Campo>
              <Campo id="f-tipo" label="Tipo de unidad">
                <input id="f-tipo" className="form-input" value={form.tipo}
                  onChange={e => setCampo('tipo', filtrarTexto(e.target.value))} placeholder="Tipo de unidad (solo texto)" />
              </Campo>
              <Campo id="f-anio" label="Año" error={errores.anio}>
                <select id="f-anio" className="form-input" value={form.anio || ''}
                  onChange={e => setCampo('anio', e.target.value)}>
                  <option value="">— Seleccione el año —</option>
                  {opcionesCatalogo(ANIOS_VEHICULO, form.anio).map(a => (
                    <option key={a} value={a}>{a}</option>
                  ))}
                </select>
              </Campo>
              <Campo id="f-motor" label="N.º de motor">
                <input id="f-motor" className="form-input" value={form.numMotor}
                  onChange={e => setCampo('numMotor', filtrarAlfanumerico(e.target.value))} placeholder="Número de motor" />
              </Campo>
              <Campo id="f-vin" label="VIN" error={errores.vin}>
                <input id="f-vin" className="form-input" value={form.vin}
                  onChange={e => setCampo('vin', filtrarVIN(e.target.value))}
                  maxLength={17} placeholder="Número de chasis / VIN (17 caracteres)"
                  style={{ textTransform: 'uppercase', fontFamily: 'var(--font-mono)', fontSize: 13 }} />
              </Campo>
              <Campo id="f-depto" label="Departamento">
                <select id="f-depto" className="form-input" value={form.departamento || ''}
                  onChange={e => {
                    const depto = e.target.value;
                    const permitidas = obtenerRutasPorDepartamento(depto);
                    // La ruta debe pertenecer al departamento elegido: si no, se limpia.
                    const rutaValida = depto && form.ruta && !permitidas.includes(form.ruta) ? '' : form.ruta;
                    setForm(prev => ({ ...prev, departamento: depto, ruta: rutaValida }));
                  }}>
                  <option value="">— Seleccione el departamento —</option>
                  {opcionesCatalogo(DEPARTAMENTOS_EL_SALVADOR, form.departamento).map(d => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </Campo>
              <Campo id="f-ruta" label="Ruta asignada">
                <select id="f-ruta" className="form-input" value={form.ruta || ''}
                  onChange={e => setCampo('ruta', e.target.value)}>
                  <option value="">— Seleccione la ruta —</option>
                  {opcionesCatalogo(obtenerRutasPorDepartamento(form.departamento), form.ruta).map(r => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
              </Campo>
              <Campo id="f-centro" label="Centro de costo">
                <input id="f-centro" className="form-input" value={form.centroCosto}
                  onChange={e => setCampo('centroCosto', e.target.value.replace(/[^A-Za-z0-9\s-]/g, '').toUpperCase())} placeholder="Se deriva del departamento" />
              </Campo>
            </div>

            <Campo id="f-obs" label="Observaciones">
              <textarea id="f-obs" rows={2} value={form.observaciones}
                onChange={e => setCampo('observaciones', e.target.value)}
                placeholder="Notas sobre la unidad" className="form-input" style={{ width: '100%' }} />
            </Campo>

            <button type="submit" className="btn btn-primary" style={{ marginTop: 6 }} disabled={guardando}>
              <TbDeviceFloppy /> {guardando ? 'Guardando…' : 'Guardar Ficha'}
            </button>
          </form>
        ) : (
          <div style={{
            display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(190px, 100%), 1fr))',
            gap: '16px 14px', marginTop: 14,
          }}>
            <Dato label="Placa" valor={vehiculo.placa} />
            <Dato label="Marca" valor={vehiculo.marca} />
            <Dato label="Modelo" valor={vehiculo.modelo} />
            <Dato label="Tipo" valor={vehiculo.tipo} />
            <Dato label="Año" valor={vehiculo.anio} />
            <Dato label="N.º de motor" valor={vehiculo.numMotor} />
            <Dato label="VIN" valor={vehiculo.vin} />
            <Dato label="Departamento" valor={vehiculo.departamento} />
            <Dato label="Ruta asignada" valor={vehiculo.ruta} />
            <Dato label="Centro de costo" valor={vehiculo.centroCosto} />
            <Dato label="Observaciones" valor={vehiculo.observaciones} />
          </div>
        )}
      </div>

      <div className="card" style={{
        marginBottom: 20,
        background: 'linear-gradient(135deg, rgba(16,148,68,0.07), var(--color-bg-card))',
      }}>
        <div className="form-section-title" style={{ marginTop: 0 }}>
          <IconoMascara className="icon" src="/iconos/personal-taller.png" size={16} /> Motorista Asignado
        </div>

        <div style={{
          display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap', marginTop: 14,
        }}>
          <div style={{
            width: 52, height: 52, borderRadius: '50%', flexShrink: 0,
            background: 'linear-gradient(135deg, var(--brand-green), #0f7a44)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            color: '#fff', fontWeight: 850, fontSize: 19, letterSpacing: -0.5,
          }}>
            {(vehiculo.conductorHabitual || '?').trim().charAt(0).toUpperCase()}
          </div>

          <div style={{ minWidth: 180, flex: 1 }}>
            <div style={{ fontSize: 10.5, letterSpacing: 1.1, fontWeight: 800, textTransform: 'uppercase', color: 'var(--color-text-muted)' }}>
              Conductor habitual
            </div>
            {editando ? (
              <>
                <input
                  type="text"
                  className="form-input name-field"
                  value={form.conductorHabitual || ''}
                  onChange={e => setCampo('conductorHabitual', filtrarTexto(e.target.value))}
                  list="lista-conductores-ficha"
                  placeholder="Escriba el nombre del motorista"
                  autoComplete="name"
                  style={{ marginTop: 5, maxWidth: 340 }}
                />
                <datalist id="lista-conductores-ficha">
                  {obtenerConductores().map(c => <option key={c} value={c} />)}
                </datalist>
              </>
            ) : (
              <div style={{
                fontSize: 18, fontWeight: 800, letterSpacing: -0.3, marginTop: 2,
                color: vehiculo.conductorHabitual ? 'var(--color-text)' : 'var(--color-text-muted)',
              }}>
                {vehiculo.conductorHabitual || 'Sin motorista asignado'}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="card">
        <div style={{
          display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start',
          gap: 10, flexWrap: 'wrap',
        }}>
          <div className="form-section-title" style={{ marginTop: 0, marginBottom: 0 }}>
            <IconoMascara className="icon" src="/iconos/camara-fotografica.png" size={16} /> Base Fotográfica ({cargandoFotos ? '…' : fotosLlenas}/4)
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--color-text-secondary)', maxWidth: 420, textAlign: 'right' }}>
            Se completa al ingresar la unidad al taller.
          </div>
        </div>

        <div style={{
          display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(150px, 100%), 1fr))',
          gap: 12, marginTop: 16,
        }}>
          {LADOS_FICHA.map(lado => {
            const foto = fotos[lado.key];
            const ocupado = actualizandoLado === lado.key;
            return (
              <div key={lado.key} style={{
                border: `1px solid ${foto ? 'rgba(20,148,68,0.4)' : 'rgba(234,179,8,0.45)'}`,
                borderRadius: 10, overflow: 'hidden', background: 'var(--color-bg-card)',
              }}>
                <div style={{
                  position: 'relative', width: '100%', aspectRatio: '4 / 3',
                  background: foto ? '#000' : 'linear-gradient(135deg, rgba(234,179,8,0.07), rgba(234,179,8,0.02))',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}>
                  {foto ? (
                    <Foto src={foto} alt={lado.label} carga="eager"
                      onAmpliar={() => setVisor({ src: foto, titulo: `${lado.label} — ${vehiculo.placa}` })}
                      style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }} />
                  ) : cargandoFotos ? (
                    <span className="foto-carga foto-carga--esperando" aria-hidden="true"
                      style={{ width: '100%', height: '100%', display: 'block' }} />
                  ) : (
                    <span style={{ fontSize: 11.5, fontWeight: 750, color: '#e6b800', textAlign: 'center', padding: 8 }}>
                      Falta costado {lado.num}
                    </span>
                  )}
                  <span style={{
                    position: 'absolute', top: 6, left: 6,
                    background: 'rgba(0,0,0,0.68)', color: '#fff', borderRadius: 5,
                    fontSize: 10, fontWeight: 800, letterSpacing: 1, padding: '2px 6px',
                  }}>
                    {lado.num}
                  </span>
                </div>
                <div style={{ padding: '7px 8px', display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ fontSize: 11.5, fontWeight: 750, color: 'var(--color-text)' }}>
                    {lado.label}
                  </div>
                  <div className="ficha-foto-acciones" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(70px, 1fr))', gap: 6 }}>
                    <button type="button"
                      className={foto ? 'btn btn-secondary' : 'btn btn-primary'}
                      onClick={() => setCamaraLado(lado.key)}
                      disabled={ocupado}
                      style={{
                        width: '100%', justifyContent: 'center', padding: '6px 3px', fontSize: 10, gap: 3,
                        gridColumn: ocupado ? '1 / -1' : 'auto',
                      }}>
                      <IconoMascara src="/iconos/camara-fotografica.png" size={12} />
                      {ocupado ? textoProceso : 'Cámara'}
                    </button>
                    {!ocupado && (
                      <button type="button"
                        className="btn btn-secondary"
                        onClick={() => pedirFoto(lado.key, false)}
                        style={{ width: '100%', justifyContent: 'center', padding: '6px 3px', fontSize: 10, gap: 3 }}>
                        <TbUpload size={12} />
                        Subir
                      </button>
                    )}
                    {foto && !ocupado && (
                      <button type="button"
                        className="btn btn-danger"
                        onClick={() => eliminarFotoLado(lado.key)}
                        title={`Eliminar la foto ${lado.label} de ${vehiculo.placa}`}
                        style={{ width: '100%', justifyContent: 'center', padding: '6px 3px', fontSize: 10, gap: 3 }}>
                        <TbTrash size={12} />
                        Eliminar
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {!cargandoFotos && faltantesFotos.length > 0 && (
          <div style={{
            marginTop: 16, display: 'flex', gap: 10, alignItems: 'flex-start',
            padding: '11px 13px', borderRadius: 9,
            background: 'rgba(134,153,46,0.09)', border: '1px solid rgba(134,153,46,0.3)',
          }}>
            <TbAlertCircle size={19} style={{ color: 'var(--color-accent)', flexShrink: 0, marginTop: 1 }} />
            <div style={{ fontSize: 13, textTransform: 'none' }}>
              <strong>Sin fotos registradas:</strong>{' '}
              <span style={{ color: 'var(--color-text-secondary)' }}>
                {faltantesFotos.join(', ')}. La base fotográfica se completa cuando la unidad ingresa al taller.
              </span>
            </div>
          </div>
        )}
      </div>

      <div style={{ marginTop: 20, display: 'flex', justifyContent: 'flex-end' }}>
        <button type="button" className="btn btn-secondary" onClick={handleBaja}
          style={{ color: '#e05a5a', borderColor: 'rgba(224,90,90,0.45)' }}>
          <TbTrash /> Dar de baja la unidad
        </button>
      </div>

      <VisorFoto
        src={visor?.src}
        titulo={visor?.titulo}
        onCerrar={() => setVisor(null)}
      />
    </div>
  );
}
