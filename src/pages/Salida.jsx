import BotonVolver from '../components/BotonVolver';
import { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  TbCircleCheck,
  TbPrinter,
  TbCheck,
  TbCircle,
  TbUpload,
  TbAlertCircle,
} from '../icons';
import { escucharOrdenes, cerrarOrden, marcarListoParaEntrega } from '../firebase/ordenesService';
import { guardarFotosBase, suscribirFotosBase } from '../services/fotosVehiculoService';
import { obtenerConductores } from '../services/vehiculosService';
import { useToast } from '../components/ToastContext';
import useDatosSinGuardar from '../hooks/useDatosSinGuardar';
import useVistaGuardada from '../hooks/useVistaGuardada';
import { useAuth } from '../context/AuthContext';
import { filtrarOrdenesPorUsuario, apoyosDeOrden } from '../services/permisosService';
import StatusBadge from '../components/StatusBadge';
import InspectionCertificateModal from '../components/InspectionCertificateModal';
import IconoMascara from '../components/IconoMascara';
import Foto from '../components/Foto';
import VisorFoto from '../components/VisorFoto';
import { archivoAJPEG, esFotoHeic, detalleFoto } from '../utils/imagenUtils';
import { hashArchivo, ladoRepetido, mensajeParaOperario } from '../utils/integridadFotos';
import CameraModal from '../components/CameraModal';

const LADOS_FICHA = [
  { key: 'frontal', num: 1, label: 'Frontal', vacio: 'Sin foto frontal' },
  { key: 'lateralIzquierdo', num: 2, label: 'Lateral Izq.', vacio: 'Sin foto lateral izq.' },
  { key: 'lateralDerecho', num: 3, label: 'Lateral Der.', vacio: 'Sin foto lateral der.' },
  { key: 'trasera', num: 4, label: 'Trasera', vacio: 'Sin foto trasera' }
];

export default function Salida() {
  const [ordenes, setOrdenes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorCarga, setErrorCarga] = useState(null);
  const [intentoCarga, setIntentoCarga] = useState(0);
  const [ordenSeleccionadaId, setOrdenSeleccionadaId] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [isCertOpen, setIsCertOpen] = useState(false);
  const [fechaSalidaTexto, setFechaSalidaTexto] = useState(() => new Date().toLocaleString('es-SV'));
  const [vista, setVista] = useVistaGuardada('salida', 'fila');

  const [personaRetira, setPersonaRetira] = useState('');
  const [observacionesFinales, setObservacionesFinales] = useState('');

  const seleccionarUnidadSalida = (id) => {
    if (id && id !== ordenSeleccionadaId) {
      // También se limpian las observaciones; si no, los textos
      // escritos para un vehículo se guardan en el siguiente.
      setPersonaRetira('');
      setObservacionesFinales('');
    }
    setOrdenSeleccionadaId(id);
  };

  const [fotosBase, setFotosBase] = useState({});
  const [cargandoFotos, setCargandoFotos] = useState(false);
  const [visor, setVisor] = useState(null);
  const [actualizandoLado, setActualizandoLado] = useState('');
  const [textoProceso, setTextoProceso] = useState('Procesando…');
  const fotoInputRef = useRef(null);
  const [camaraLado, setCamaraLado] = useState('');
  const ladoPendienteRef = useRef('');

  const { addToast, confirm } = useToast();
  const { currentUser, isAdmin, isSuperAdmin } = useAuth();
  const navigate = useNavigate();
  const [conductores] = useState(() => obtenerConductores());

  useDatosSinGuardar(Boolean(personaRetira.trim() || observacionesFinales.trim()), confirm);

  useEffect(() => {
    const reloj = setInterval(() => {
      setFechaSalidaTexto(new Date().toLocaleString('es-SV'));
    }, 30000);
    return () => clearInterval(reloj);
  }, []);

  useEffect(() => {
    const unsubscribe = escucharOrdenes(
      (data) => {
        setOrdenes(data);
        setErrorCarga(null);
        setLoading(false);
      },
      () => {
        setErrorCarga('No se pudieron cargar las órdenes de trabajo.');
        setLoading(false);
      }
    );
    return () => unsubscribe();
  }, [intentoCarga]);

  // Tres recorridos sobre la colección + ordenación: se memoizan para que el
  // reloj de 30 s y cada snapshot no re-filtren toda la lista en cada render.
  const { ordenesListas, otrasEnTaller, ordenActual } = useMemo(() => {
    const visibles = filtrarOrdenesPorUsuario(ordenes, currentUser);
    return {
      ordenesListas: visibles.filter(o => o.estado === 'listo_entrega' || o.estado === 'finalizado'),
      otrasEnTaller: visibles.filter(o => o.estado !== 'finalizado' && o.estado !== 'listo_entrega' && o.estado !== 'entregado' && o.estado !== 'cancelado'),
      ordenActual: visibles.find(o => o.id === ordenSeleccionadaId),
    };
  }, [ordenes, currentUser, ordenSeleccionadaId]);

  const claveFotos = ordenActual?.placa || '';
  const [claveFotosPrevia, setClaveFotosPrevia] = useState(null);

  if (claveFotosPrevia !== claveFotos) {
    setClaveFotosPrevia(claveFotos);
    if (claveFotos) {
      setCargandoFotos(true);
    } else {
      setFotosBase({});
    }
  }

  useEffect(() => {
    if (!claveFotos) return undefined;
    // Pintado inmediato con lo último visto + revalidación en segundo plano.
    return suscribirFotosBase(claveFotos, (reg) => {
      setFotosBase(reg || {});
      setCargandoFotos(false);
    });
  }, [claveFotos]);

  const pedirFotoLado = (lado, desdeCamara = false) => {
    ladoPendienteRef.current = lado;
    const inp = fotoInputRef.current;
    if (!inp) return;
    inp.value = '';
    if (desdeCamara) inp.setAttribute('capture', 'environment');
    else inp.removeAttribute('capture');
    inp.click();
  };

  const procesarFotoLado = async (lado, file) => {
    if (!file || !lado || !ordenActual?.placa) return;

    setActualizandoLado(lado);
    setTextoProceso('Procesando…');
    try {
      // En HEIC la conversión es lo más lento: se avisa en la tarjeta.
      if (await esFotoHeic(file)) setTextoProceso('Convirtiendo HEIC…');
      const fileJPEG = await archivoAJPEG(file);
      const hash = await hashArchivo(fileJPEG);
      const repetidaEn = ladoRepetido(hash, fotosBase?.hashes, lado);
      if (repetidaEn) {
        const etiqueta =
          LADOS_FICHA.find((l) => l.key === repetidaEn)?.label || repetidaEn;
        addToast(
          `Esta imagen ya está en ${etiqueta}: cada costado necesita la suya.`,
          'error',
        );
        return;
      }
      const { registro, errores, guardadoEnNube, motivoNube } = await guardarFotosBase(
        ordenActual.placa,
        { [lado]: fileJPEG },
        currentUser?.nombre || ''
      );
      if (errores.length > 0) {
        addToast(
          `No se actualizó: ${errores.join(', ')}. Se conservó la foto anterior.`,
          'warning',
          7000
        );
      } else if (guardadoEnNube === false) {
        addToast(
          `La foto se guardó sólo en este dispositivo (${motivoNube || 'no se pudo guardar en la nube'}): no quedará visible para los demás.`,
          'warning',
          8000
        );
      } else {
        setFotosBase((prev) => ({ ...prev, ...registro }));
        addToast(`Foto ${lado} actualizada en la base del vehículo.`, 'success');
      }
    } catch (err) {
      console.error(err);
      addToast(
        mensajeParaOperario(err, `No se pudo procesar la foto (${detalleFoto(file)}). Intente con otra foto.`),
        'error',
      );
    } finally {
      setActualizandoLado('');
    }
  };

  const handleFotoLado = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return; // selector cancelado
    if (!ladoPendienteRef.current || !ordenActual?.placa) {
      addToast('No se pudo identificar el costado. Vuelve a tocar "Subir".', 'warning');
      return;
    }
    await procesarFotoLado(ladoPendienteRef.current, file);
  };

  const handleCerrarOrden = async (e) => {
    e.preventDefault();

    // Se valida contra `ordenActual` (no sólo el id seleccionado):
    // si la orden desaparece de la lista por una actualización remota,
    // el formulario no debe operar con una unidad inexistente.
    if (!ordenActual) {
      addToast('Por favor selecciona una orden de trabajo', 'warning');
      return;
    }
    if (ordenActual.estado !== 'listo_entrega') {
      addToast('Sólo se pueden cerrar unidades en estado "Listo para Entrega".', 'warning');
      return;
    }

    if (!personaRetira.trim()) {
      addToast('Indique el nombre del motorista que retira la unidad.', 'warning');
      return;
    }

    const fotosSalida = Array.isArray(ordenActual?.fotosSalida) ? ordenActual.fotosSalida : [];
    const fotosLados = ordenActual?.fotosLados || {};
    const ladosConFoto = Object.values(fotosLados).filter(Boolean).length;
    const ladosBaseConFoto = ['frontal', 'lateralIzquierdo', 'lateralDerecho', 'trasera']
      .filter((k) => Boolean(fotosBase?.[k])).length;
    if (fotosSalida.length === 0 && ladosConFoto === 0 && ladosBaseConFoto === 0) {
      addToast('Debe registrar al menos una foto de salida del vehículo antes de cerrar la orden.', 'warning');
      return;
    }

    const entregadoPor = currentUser?.nombre || 'Recepción de Taller';

    const confirmado = await confirm({
      title: '¿Confirmar entrega y cierre de orden?',
      message: `Se cerrará la orden de "${ordenActual.placa || ''}" y quedará registrada como entregada a "${personaRetira.trim()}".`,
      confirmText: 'Sí, confirmar salida y cerrar orden',
      cancelText: 'Revisar datos',
      danger: false,
      icon: <TbCircleCheck size={28} />
    });
    if (!confirmado) return;

    setGuardando(true);
    try {
      await cerrarOrden(ordenActual.id, {
        personaRetira: personaRetira.trim(),
        empleadoDespacha: entregadoPor,
        observacionesFinales: observacionesFinales.trim(),
        recomendaciones: ''
      });

      addToast(`Vehículo ${ordenActual.placa || ''} entregado. Orden cerrada.`, 'success');
      // La ruta /admin/historial exige rol admin; los demás roles terminaban
      // rebotando en /. Se navega a la vista que cada rol sí puede abrir.
      navigate(isAdmin || isSuperAdmin ? '/admin/historial' : '/ordenes');
    } catch (err) {
      console.error(err);
      addToast('Error al cerrar la orden: ' + err.message, 'error');
    } finally {
      setGuardando(false);
    }
  };

  if (loading) {
    return (
      <div className="loading-spinner">
        <div className="spinner" />
      </div>
    );
  }

  if (errorCarga) {
    return (
      <div className="animate-fade-in">
        <div className="page-header">
          <BotonVolver a="/ordenes" etiqueta="Volver a Órdenes" />
          <h1>Salida y Cierre de Orden</h1>
        </div>
        <div className="empty-state" style={{ padding: 40, textAlign: 'center' }}>
          <TbAlertCircle style={{ fontSize: 36, color: 'var(--color-danger, #ef4444)', marginBottom: 8 }} />
          <h4 style={{ fontSize: 15 }}>{errorCarga}</h4>
          <p style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>Revisa tu conexión a internet e inténtalo de nuevo.</p>
          <button type="button" className="btn btn-primary" onClick={() => setIntentoCarga(n => n + 1)}>
            Reintentar
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="animate-fade-in">
      <div className="page-header">
        <BotonVolver a="/ordenes" etiqueta="Volver a Órdenes" />
        <h1>Salida y Cierre de Orden</h1>
        <p>Egreso y entrega de la unidad.</p>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(320px, 100%), 1fr))', gap: 24 }}>
        <div className="card">
          <div className="form-section-title" style={{ marginTop: 0, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <span><IconoMascara className="icon" src="/iconos/salida-taller.png" size={16} /> Unidades Listas para Entrega</span>
            <div className="btn-group">
              <button
                type="button"
                className={`btn btn-sm ${vista === 'fila' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setVista('fila')}
              >
                Vista Fila
              </button>
              <button
                type="button"
                className={`btn btn-sm ${vista === 'cards' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setVista('cards')}
              >
                Vista Cuadrícula
              </button>
            </div>
          </div>

          <p style={{ fontSize: 13, color: 'var(--color-text-muted)', marginBottom: 16 }}>
            Listos para retiro:
          </p>

          {vista === 'fila' ? (
            <div className="table-container">
              <table className="table">
                <thead>
                  <tr>
                    <th>Placa</th>
                    <th>Vehículo</th>
                    <th>Mecánico</th>
                  </tr>
                </thead>
                <tbody>
                  {ordenesListas.length === 0 ? (
                    <tr>
                      <td colSpan={3} style={{ textAlign: 'center', padding: 24, color: 'var(--color-text-muted)', fontSize: 13 }}>
                        No hay vehículos finalizados. Termina un trabajo en Taller.
                      </td>
                    </tr>
                  ) : (
                    ordenesListas.map(ord => (
                      <tr
                        key={ord.id}
                        onClick={() => seleccionarUnidadSalida(ord.id)}
                        title="Toca para seleccionar la unidad y abrir el cierre"
                        style={{
                          cursor: 'pointer',
                          background: ordenSeleccionadaId === ord.id ? 'rgba(134,153,46,0.07)' : undefined
                        }}
                      >
                        <td className="placa" style={{ whiteSpace: 'nowrap' }}>
                          <span style={{ color: ordenSeleccionadaId === ord.id ? '#22c55e' : 'var(--color-accent)', marginRight: 4 }}>
                            {ordenSeleccionadaId === ord.id ? <TbCheck size={12} /> : <TbCircle size={8} />}
                          </span>
                          {ord.placa}
                        </td>
                        <td>{ord.marca} {ord.modelo}</td>
                        <td style={{ fontSize: 12 }}>
                          {ord.mecanicoAsignado || 'General'}
                          {apoyosDeOrden(ord).filter(Boolean).length ? ` + ${apoyosDeOrden(ord).filter(Boolean).join(', ')}` : ''}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {ordenesListas.map(ord => (
                <div
                  key={ord.id}
                  onClick={() => seleccionarUnidadSalida(ord.id)}
                  style={{
                    padding: 14,
                    borderRadius: 'var(--radius-md)',
                    border: `2px solid ${ordenSeleccionadaId === ord.id ? 'var(--color-accent)' : 'var(--color-border)'}`,
                    background: ordenSeleccionadaId === ord.id ? 'var(--color-accent-light)' : 'var(--color-bg-input)',
                    cursor: 'pointer',
                    transition: 'all 0.2s'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong style={{ fontSize: 16, fontFamily: 'var(--font-mono)' }}>{ord.placa}</strong>
                    <StatusBadge estado="finalizado" />
                  </div>
                  <div style={{ fontSize: 13, color: 'var(--color-text-secondary)', marginTop: 4 }}>
                    {ord.marca} {ord.modelo} • Mecánico: {ord.mecanicoAsignado || 'General'}{apoyosDeOrden(ord).filter(Boolean).length ? ` + ${apoyosDeOrden(ord).filter(Boolean).join(', ')}` : ''}
                  </div>
                </div>
              ))}

              {ordenesListas.length === 0 && (
                <div className="empty-state" style={{ padding: 24 }}>
                  <TbCircleCheck style={{ fontSize: 36, color: 'var(--color-text-muted)', marginBottom: 8 }} />
                  <h4 style={{ fontSize: 15, color: 'var(--color-text-secondary)' }}>No hay vehículos marcados como "Finalizado"</h4>
                  <p style={{ fontSize: 12 }}>Termina un trabajo en Taller o elige otra unidad activa.</p>
                </div>
              )}
            </div>
          )}

          {otrasEnTaller.length > 0 && (
            <div style={{ marginTop: 24, paddingTop: 16, borderTop: '1px solid var(--color-border)' }}>
              <label className="form-label">Otras unidades en taller:</label>
              <select
                className="form-select"
                style={{ marginTop: 8 }}
                value={ordenSeleccionadaId}
                onChange={(e) => seleccionarUnidadSalida(e.target.value)}
              >
                <option value="">Seleccionar vehículo...</option>
                {otrasEnTaller.map(o => (
                  <option key={o.id} value={o.id}>
                    {o.placa} - {o.marca} {o.modelo} ({o.estado})
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="card">
          <form onSubmit={handleCerrarOrden}>
            <div className="form-section-title" style={{ marginTop: 0 }}>
              <IconoMascara className="icon" src="/iconos/registro.png" size={16} /> Datos de Cierre y Retiro
            </div>

            {ordenActual ? (
              <div style={{
                background: 'var(--color-bg-input)',
                padding: 14,
                borderRadius: 'var(--radius-md)',
                marginBottom: 16,
                border: '1px solid var(--color-border)'
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>Vehículo de Flota</div>
                    <div style={{ fontSize: 17, fontWeight: 800, color: 'var(--color-accent)' }}>
                      {ordenActual.placa} — {ordenActual.marca} {ordenActual.modelo}
                    </div>
                  </div>
                </div>

                {ordenActual.estado === 'finalizado' && (
                  <div style={{
                    marginTop: 12,
                    padding: '10px 14px',
                    background: 'rgba(34, 197, 94, 0.1)',
                    border: '1px solid rgba(34, 197, 94, 0.3)',
                    borderRadius: 6,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                    fontSize: 12
                  }}>
                    <div style={{ color: 'var(--color-text-primary)' }}>
                      <strong>Reparación técnica concluida.</strong> La unidad aún no ha sido clasificada como lista para entrega.
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm btn-success"
                      style={{ fontSize: 11, padding: '4px 10px', flexShrink: 0 }}
                      onClick={async () => {
                        try {
                          await marcarListoParaEntrega(ordenActual.id, 'Inspección de control de calidad aprobada');
                          addToast('Unidad actualizada a: Listo para Entrega', 'success');
                        } catch (err) {
                          addToast('Error: ' + err.message, 'error');
                        }
                      }}
                    >
                      <TbCircleCheck /> Marcar Listo para Entrega
                    </button>
                  </div>
                )}

                <div style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(min(180px, 100%), 1fr))',
                  gap: 8,
                  marginTop: 10,
                  paddingTop: 10,
                  borderTop: '1px solid var(--color-border)',
                  fontSize: 12
                }}>
                  <div>
                    <span style={{ color: 'var(--color-text-muted)' }}>Departamento: </span>
                    <strong>{ordenActual.departamento || 'San Salvador'}</strong>
                  </div>
                  <div>
                    <span style={{ color: 'var(--color-text-muted)' }}>Ruta: </span>
                    <strong>{ordenActual.ruta ? ordenActual.ruta.substring(0, 26) + '...' : 'General'}</strong>
                  </div>
                  <div>
                    <span style={{ color: 'var(--color-text-muted)' }}>Técnico Mecánico: </span>
                    <strong>{ordenActual.mecanicoAsignado || 'General'}{apoyosDeOrden(ordenActual).filter(Boolean).length ? ` + ${apoyosDeOrden(ordenActual).filter(Boolean).join(', ')}` : ''}</strong>
                  </div>
                  <div>
                    <span style={{ color: 'var(--color-text-muted)' }}>Ingreso: </span>
                    <span>{ordenActual.fechaIngreso?.toDate ? new Date(ordenActual.fechaIngreso.toDate()).toLocaleDateString('es-SV') : '—'}</span>
                  </div>
                </div>
              </div>
            ) : (
              <div style={{
                background: 'rgba(249,115,22,0.08)',
                padding: 12,
                borderRadius: 'var(--radius-md)',
                marginBottom: 16,
                color: 'var(--color-accent)',
                fontSize: 13,
                display: 'flex',
                alignItems: 'center',
                gap: 8
              }}>
                <TbAlertCircle /> Selecciona una unidad para comenzar el cierre.
              </div>
            )}

            <fieldset
              disabled={!ordenActual}
              style={{
                border: 'none',
                padding: 0,
                margin: 0,
                opacity: ordenActual ? 1 : 0.45,
                pointerEvents: ordenActual ? 'auto' : 'none',
                transition: 'opacity 0.25s ease'
              }}
            >
            <div className="form-group" style={{ marginBottom: 16 }}>
              <label className="form-label">Motorista / Conductor que Recibe el Vehículo *</label>
              <input
                type="text"
                className="form-input name-field"
                value={personaRetira}
                onChange={(e) => setPersonaRetira(e.target.value.replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ\s.'-]/g, ''))}
                placeholder="Nombre completo del motorista..."
                list="lista-conductores-salida"
                required
              />
              <datalist id="lista-conductores-salida">
                {conductores.map(c => <option key={c} value={c} />)}
              </datalist>
            </div>

            <div className="form-group" style={{ marginBottom: 16 }}>
              <label className="form-label">Entregado por</label>
              <input
                type="text"
                className="form-input"
                disabled
                value={currentUser?.nombre || 'Recepción de Taller'}
                style={{ opacity: 0.75, cursor: 'not-allowed' }}
              />
            </div>

            <div className="form-group" style={{ marginBottom: 16 }}>
              <label className="form-label">Fecha y Hora de Salida</label>
              <input
                type="text"
                className="form-input"
                disabled
                value={fechaSalidaTexto}
                style={{ opacity: 0.7 }}
              />
            </div>

            <div className="form-group" style={{ marginBottom: 16 }}>
              <label className="form-label">Observaciones Finales Técnicas</label>
              <textarea
                className="form-textarea"
                rows={4}
                placeholder="Trabajos realizados o recomendaciones..."
                value={observacionesFinales}
                onChange={(e) => setObservacionesFinales(e.target.value)}
              />
            </div>

            <div className="form-group" style={{ marginBottom: 20 }}>
              <label className="form-label">Fotos de Estado al Entregar</label>
              <p style={{ fontSize: 12, color: 'var(--color-text-muted)', marginBottom: 10 }}>
                Si algo cambió, reemplace el costado: nunca se acumulan fotos.
              </p>

              <input
                type="file"
                ref={fotoInputRef}
                accept="image/*"
                style={{ display: 'none' }}
                onChange={handleFotoLado}
              />
              <CameraModal
                isOpen={Boolean(camaraLado)}
                onClose={() => setCamaraLado('')}
                onFoto={archivo => procesarFotoLado(camaraLado, archivo)}
              />

              {!ordenActual ? (
                <div style={{
                  padding: 16,
                  textAlign: 'center',
                  fontSize: 13,
                  color: 'var(--color-text-muted)',
                  border: '1px dashed var(--color-border)',
                  borderRadius: 'var(--radius-md)'
                }}>
                  Selecciona una unidad para ver sus 4 fotos.
                </div>
              ) : cargandoFotos ? (
                <div style={{ display: 'flex', justifyContent: 'center', padding: 20 }}>
                  <div className="spinner" style={{ width: 22, height: 22, borderWidth: 2 }} />
                </div>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
                  {LADOS_FICHA.map((lado) => {
                    const foto = fotosBase?.[lado.key];
                    const ocupado = actualizandoLado === lado.key;
                    return (
                      <div
                        key={lado.key}
                        style={{
                          border: '1px solid var(--color-border)',
                          borderRadius: 'var(--radius-md)',
                          overflow: 'hidden',
                          background: 'var(--color-bg-input)'
                        }}
                      >
                        <div style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 6,
                          padding: '6px 8px',
                          fontSize: 11,
                          borderBottom: '1px solid var(--color-border)'
                        }}>
                          <span style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
                            <IconoMascara src="/iconos/camara-fotografica.png" size={12} estilo={{ verticalAlign: -1, marginRight: 3 }} />
                            {lado.num}. {lado.label}
                          </span>
                        </div>
                        {foto ? (
                          <Foto
                            src={foto}
                            alt={lado.label}
                            onAmpliar={() => setVisor({ src: foto, titulo: `${lado.label} — ${claveFotos}` })}
                            style={{ width: '100%', height: 110, objectFit: 'cover', display: 'block' }}
                          />
                        ) : (
                          <div style={{
                            height: 110,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: 6,
                            fontSize: 12,
                            color: 'var(--color-text-muted)'
                          }}>
                            <IconoMascara src="/iconos/camara-fotografica.png" size={16} /> {lado.vacio}
                          </div>
                        )}
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, padding: 8 }}>
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => setCamaraLado(lado.key)}
                            disabled={ocupado}
                            style={{
                              gridColumn: ocupado ? '1 / -1' : 'auto',
                              justifyContent: 'center', fontSize: 11, padding: '5px 6px'
                            }}
                          >
                            <IconoMascara src="/iconos/camara-fotografica.png" size={12} /> {ocupado ? textoProceso : 'Cámara'}
                          </button>
                          {!ocupado && (
                            <button
                              type="button"
                              className="btn btn-sm btn-secondary"
                              onClick={() => pedirFotoLado(lado.key, false)}
                              style={{ justifyContent: 'center', fontSize: 11, padding: '5px 6px' }}
                            >
                              <TbUpload size={12} /> Subir
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {ordenActual && (
              <button
                type="button"
                className="btn btn-secondary btn-lg"
                style={{ width: '100%', marginBottom: 12, gap: 8, borderColor: 'var(--color-accent)', color: 'var(--color-accent)', whiteSpace: 'normal' }}
                onClick={() => setIsCertOpen(true)}
              >
                <TbPrinter /> Vista Previa Acta de Taller
              </button>
            )}

            {ordenActual && ordenActual.estado !== 'listo_entrega' && (
              <p style={{ fontSize: 12, color: 'var(--color-accent)', margin: '0 0 10px', textAlign: 'center' }}>
                {ordenActual.estado === 'finalizado'
                  ? 'Para cerrar la unidad, primero marca "Listo para Entrega" con el botón de control de calidad.'
                  : 'Solo se pueden cerrar unidades en estado "Listo para Entrega".'}
              </p>
            )}

            <button
              type="submit"
              className="btn btn-primary btn-lg"
              style={{ width: '100%', gap: 10, whiteSpace: 'normal' }}
              disabled={guardando || !ordenActual || ordenActual.estado !== 'listo_entrega'}
            >
              {guardando ? (
                <>
                  <div className="spinner" style={{ width: 18, height: 18, borderWidth: 2 }} />
                  Procesando Cierre...
                </>
              ) : (
                <>
                  <TbCircleCheck /> Confirmar Salida y Cerrar Orden
                </>
              )}
            </button>
            </fieldset>
          </form>
        </div>
      </div>

      {ordenActual && (
        <InspectionCertificateModal
          isOpen={isCertOpen}
          onClose={() => setIsCertOpen(false)}
          orden={{
            ...ordenActual,
            personaRetira: personaRetira || ordenActual.conductorEntrega,
            observacionesFinales
          }}
        />
      )}

      <VisorFoto
        src={visor?.src}
        titulo={visor?.titulo}
        onCerrar={() => setVisor(null)}
      />
    </div>
  );
}
