import { useState, useEffect, useMemo, Fragment } from 'react';
import { Link } from 'react-router-dom';
import { TbTools, TbMapPin, TbChevronRight, TbChevronDown, TbEye, TbSearch, TbPrinter, TbAlertTriangle } from '../icons';
import { escucharOrdenes, formatoOT } from '../firebase/ordenesService';
import { useAuth } from '../context/AuthContext';
import { obtenerMecanicosActivos } from '../services/usuariosService';
import { visiblesParaTaller, esColaRecepcion, apoyosDeOrden } from '../services/permisosService';
import StatusBadge from '../components/StatusBadge';
import { formatearMiles } from '../utils/formato';
import OrdenOperativa from '../components/OrdenOperativa';
import BotonVolver from '../components/BotonVolver';
import InspectionCertificateModal from '../components/InspectionCertificateModal';
import useVistaGuardada from '../hooks/useVistaGuardada';
import { ordenarOrdenes, ORDENES_POR_PAGINA } from '../utils/ordenarOrdenes';

export default function Taller() {
  const [ordenes, setOrdenes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorCarga, setErrorCarga] = useState(null);
  const [intentoCarga, setIntentoCarga] = useState(0);
  const [busqueda, setBusqueda] = useState('');
  const [ordenCertificado, setOrdenCertificado] = useState(null);
  const [mecanicos, setMecanicos] = useState(() => obtenerMecanicosActivos());
  const [mecanicoFiltro, setMecanicoFiltro] = useState('Todos');
  const [estadoFiltro, setEstadoFiltro] = useState('activos');
  const [vista, setVista] = useVistaGuardada('taller', 'fila');
  const [ordenAbierta, setOrdenAbierta] = useState(null);
  const [visibles, setVisibles] = useState(ORDENES_POR_PAGINA);

  const { isMecanico, currentUser } = useAuth();

  const [filtrosPrevios, setFiltrosPrevios] = useState(null);

  if (filtrosPrevios !== `${busqueda}|${mecanicoFiltro}|${estadoFiltro}`) {
    setFiltrosPrevios(`${busqueda}|${mecanicoFiltro}|${estadoFiltro}`);
    setVisibles(ORDENES_POR_PAGINA);
  }

  const toggleOrden = (id) => setOrdenAbierta((prev) => (prev === id ? null : id));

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

    const handleUsers = () => setMecanicos(obtenerMecanicosActivos());
    window.addEventListener('pan_sinai_users_updated', handleUsers);

    return () => {
      unsubscribe();
      window.removeEventListener('pan_sinai_users_updated', handleUsers);
    };
  }, [intentoCarga]);

  // Filtrado + orden: se recalcula sólo cuando cambian los datos, el usuario
  // o los filtros. Antes se ejecutaba en cada render (y el reloj de 30 s de
  // la página provocaba re-filtrar toda la colección en cada tic).
  const ordenesFiltradas = useMemo(() => {
    const visibles = visiblesParaTaller(ordenes, currentUser);
    const filtradas = visibles.filter((o) => {
      if (busqueda.trim()) {
        const q = busqueda.trim().toLowerCase();
        const qDigitos = busqueda.replace(/\D/g, '');
        const match =
          o.placa?.toLowerCase().includes(q) ||
          o.marca?.toLowerCase().includes(q) ||
          o.modelo?.toLowerCase().includes(q) ||
          o.departamento?.toLowerCase().includes(q) ||
          o.ruta?.toLowerCase().includes(q) ||
          o.mecanicoAsignado?.toLowerCase().includes(q) ||
          o.conductorEntrega?.toLowerCase().includes(q) ||
          formatoOT(o).toLowerCase().includes(q) ||
          (qDigitos && String(o.numeroOrden || '') === qDigitos);
        if (!match) return false;
      }
      if (estadoFiltro === 'activos' && (o.estado === 'entregado' || o.estado === 'cancelado')) return false;
      if (estadoFiltro !== 'todos' && estadoFiltro !== 'activos' && o.estado !== estadoFiltro) return false;
      if (mecanicoFiltro !== 'Todos') {
        const esAsignado = o.mecanicoAsignado === mecanicoFiltro || apoyosDeOrden(o).includes(mecanicoFiltro);
        const tieneActividad = (o.actividades || []).some(a => a.mecanicoAsignado === mecanicoFiltro);
        if (!esAsignado && !tieneActividad) return false;
      }
      return true;
    });
    return ordenarOrdenes(filtradas);
  }, [ordenes, currentUser, busqueda, estadoFiltro, mecanicoFiltro]);

  // Al cambiar el número de órdenes filtradas (cierre, cancelación o
  // eliminación) se reinicia la paginación para no mostrar una página de
  // más o vacía.
  const [totalPrevio, setTotalPrevio] = useState(ordenesFiltradas.length);
  if (totalPrevio !== ordenesFiltradas.length) {
    setTotalPrevio(ordenesFiltradas.length);
    setVisibles(ORDENES_POR_PAGINA);
  }

  const ordenesMostradas = ordenesFiltradas.slice(0, visibles);
  const pendientesCargar = ordenesFiltradas.length - ordenesMostradas.length;

  if (loading) {
    return (
      <div className="loading-spinner">
        <div className="spinner" />
      </div>
    );
  }

  if (errorCarga) {
    return (
      <div className="empty-state" style={{ padding: 40, textAlign: 'center' }}>
        <TbAlertTriangle style={{ fontSize: 36, color: 'var(--color-danger, #ef4444)', marginBottom: 8 }} />
        <h4 style={{ fontSize: 15 }}>{errorCarga}</h4>
        <p style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>Revisa tu conexión a internet e inténtalo de nuevo.</p>
        <button type="button" className="btn btn-primary" onClick={() => setIntentoCarga(n => n + 1)}>
          Reintentar
        </button>
      </div>
    );
  }

  return (
    <div className="animate-fade-in">
      <div className="page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 16 }}>
        <div>
          <BotonVolver a="/inicio" etiqueta="Volver a Inicio" />
          <h1>Área de Reparación</h1>
          <p>Supervisión en vivo y tiempos por mecánico.</p>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <div className="btn-group">
            <button
              className={`btn btn-sm ${vista === 'fila' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setVista('fila')}
            >
              Vista Fila
            </button>
            <button
              className={`btn btn-sm ${vista === 'cards' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setVista('cards')}
            >
              Vista Cuadrícula
            </button>
          </div>
          <Link to="/nueva-orden" className="btn btn-primary">
            + Ingreso de Unidad
          </Link>
        </div>
      </div>

      <div className="filters-bar-sticky" style={{ marginBottom: 14 }}>
        <div className="search-input-wrapper">
          <TbSearch className="search-icon" />
          <input
            type="text"
            className="form-input"
            placeholder="Buscar por placa, modelo, técnico o motorista..."
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
          />
        </div>
      </div>

      <div className="filters-bar" style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-end', background: 'var(--color-bg-card)', padding: '16px', borderRadius: 'var(--radius-lg)', border: '1px solid var(--color-border)', marginBottom: 24 }}>
        {!isMecanico && (
          <div className="form-group" style={{ flex: '1 1 240px', minWidth: 200, marginBottom: 0 }}>
            <label className="form-label">Mecánico Responsable</label>
            <select
              className="form-select"
              value={mecanicoFiltro}
              onChange={(e) => setMecanicoFiltro(e.target.value)}
            >
              <option value="Todos">Todos los Mecánicos Activos</option>
              {mecanicos.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </div>
        )}

        <div className="form-group" style={{ flex: '1 1 240px', minWidth: 200, marginBottom: 0 }}>
          <label className="form-label">Estado Operativo</label>
          <select
            className="form-select"
            value={estadoFiltro}
            onChange={(e) => setEstadoFiltro(e.target.value)}
          >
            <option value="activos">Vehículos Activos en Taller</option>
            <option value="ingresado">Recién Ingresados / Diagnóstico</option>
            <option value="en_proceso">Trabajo en Proceso Activo</option>
            <option value="esperando_repuestos">Esperando Repuestos</option>
            <option value="pausado">Trabajo Pausado</option>
            <option value="finalizado">Reparación Finalizada</option>
            <option value="listo_entrega">Listo para Entrega</option>
            <option value="todos">Ver Todo el Registro Histórico</option>
          </select>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="badge badge-info" style={{ padding: '8px 12px', fontSize: 13, height: 42, display: 'inline-flex', alignItems: 'center' }}>
            {ordenesFiltradas.length} {ordenesFiltradas.length === 1 ? 'unidad mostrada' : 'unidades mostradas'}
          </span>
        </div>
      </div>

      {ordenesFiltradas.length === 0 ? (
        <div className="empty-state">
          <TbTools className="empty-state-icon" />
          <h3>No hay vehículos con los filtros seleccionados</h3>
          <p>No se registran unidades asignadas en el área de reparación con este criterio.</p>
        </div>
      ) : vista === 'fila' ? (
        <div className="table-container">
          <table className="table">
            <thead>
              <tr>
                <th>Puesto / OT</th>
                <th>Placa</th>
                <th>Unidad / Vehículo</th>
                <th>Departamento / Ruta</th>
                <th>Área Técnica</th>
                <th>Responsable / Apoyos</th>
                <th>Estado Operativo</th>
                <th>Acción</th>
              </tr>
            </thead>
            <tbody>
              {ordenesMostradas.map((orden, index) => {
                const apoyos = apoyosDeOrden(orden).filter(Boolean);
                return (
                  <Fragment key={orden.id}>
                    <tr
                      onClick={() => toggleOrden(orden.id)}
                      title="Toca para ver asignación, actividades y cronómetro"
                      style={{
                        cursor: 'pointer',
                        background: ordenAbierta === orden.id ? 'rgba(134,153,46,0.07)' : undefined
                      }}
                    >
                      <td style={{ fontFamily: 'var(--font-mono)', fontSize: 12, whiteSpace: 'nowrap' }}>
                        {ordenAbierta === orden.id
                          ? <TbChevronDown style={{ verticalAlign: -2, color: 'var(--color-accent)', marginRight: 4 }} />
                          : <TbChevronRight style={{ verticalAlign: -2, marginRight: 4 }} />}
                        <span style={{ fontWeight: 800, color: 'var(--color-text-secondary)' }}>P{index + 1}</span>
                        <span style={{ color: 'var(--color-text-muted)' }}> · {formatoOT(orden)}</span>
                      </td>
                      <td className="placa">
                        <span style={{ color: 'var(--color-accent)', marginRight: 4 }}>●</span>
                        {orden.placa || 'S/P'}
                      </td>
                      <td>
                        <strong>{orden.marca}</strong> {orden.modelo} {orden.anio ? `(${orden.anio})` : ''}
                        {orden.kilometraje ? (
                          <div style={{ fontSize: 11, color: 'var(--color-accent)', fontFamily: 'var(--font-mono)' }}>
                            {formatearMiles(orden.kilometraje)} km
                          </div>
                        ) : null}
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                          <span className="badge badge-en-proceso" style={{ fontSize: 10, alignSelf: 'flex-start', padding: '1px 6px' }}>
                            <TbMapPin style={{ marginRight: 2 }} /> {orden.departamento || 'San Salvador'}
                          </span>
                          <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                            {orden.ruta ? orden.ruta.substring(0, 24) + '...' : 'General'}
                          </span>
                        </div>
                      </td>
                      <td>
                        <span className="tech-tag">{orden.areaPrincipal}</span>
                      </td>
                      <td>
                        {esColaRecepcion(orden) ? (
                          <span style={{ color: 'var(--color-accent)', fontWeight: 700, fontSize: 12 }}>Pendiente de asignación</span>
                        ) : (
                          <>
                            {orden.mecanicoAsignado || <span style={{ color: 'var(--color-text-muted)' }}>Sin asignar</span>}
                            {apoyos.length ? <span style={{ color: 'var(--color-text-muted)' }}> + {apoyos.join(', ')}</span> : null}
                          </>
                        )}
                      </td>
                      <td>
                        <StatusBadge estado={orden.estado} />
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'flex', gap: 6 }} onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            className={`btn btn-sm ${ordenAbierta === orden.id ? 'btn-primary' : 'btn-secondary'}`}
                            onClick={() => toggleOrden(orden.id)}
                            title="Desplegar asignación, actividades y controles"
                          >
                            {ordenAbierta === orden.id ? 'Cerrar' : 'Actividades'}
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => setOrdenCertificado(orden)}
                            title="Ver e imprimir acta de taller de la unidad"
                          >
                            <TbPrinter /> Acta
                          </button>
                          <Link to={`/ordenes/${orden.id}`} className="btn btn-secondary btn-sm" title="Ver detalle de orden">
                            <TbEye /> Detalle
                          </Link>
                        </div>
                      </td>
                    </tr>
                    {ordenAbierta === orden.id && (
                      <tr>
                        <td colSpan={8} style={{ padding: 0, background: 'var(--color-bg-secondary)', borderBottom: '2px solid rgba(134,153,46,0.35)' }}>
                          <div style={{ padding: '14px 16px' }} onClick={(e) => e.stopPropagation()}>
                            <OrdenOperativa
                              orden={orden}
                              todasLasOrdenes={ordenes}
                              mecanicos={mecanicos}
                            />
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="order-cards-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(360px, 100%), 1fr))', gap: 20 }}>
          {ordenesMostradas.map((orden, index) => (
            <div key={orden.id} className={`order-card estado-${orden.estado}`} style={{ display: 'flex', flexDirection: 'column' }}>
              <div className="order-card-header">
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className="order-card-placa">{orden.placa}</span>
                    <span className="tech-tag" style={{ background: 'rgba(255,255,255,0.06)', color: 'var(--color-text-secondary)', padding: '2px 8px', borderRadius: 4, fontSize: 11, fontWeight: 700 }}>
                      PUESTO {index + 1} &bull; ÁREA DE REPARACIÓN
                    </span>
                  </div>
                  <div style={{ fontSize: 13, color: 'var(--color-text-secondary)', marginTop: 3 }}>
                    {orden.marca} {orden.modelo} {orden.anio ? `(${orden.anio})` : ''}
                    {orden.kilometraje ? <span style={{ marginLeft: 6, color: 'var(--color-accent)', fontFamily: 'var(--font-mono)' }}>&bull; {formatearMiles(orden.kilometraje)} km</span> : null}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                    <span className="badge badge-en-proceso" style={{ fontSize: 10, padding: '2px 6px' }}>
                      <TbMapPin style={{ marginRight: 2 }} /> {orden.departamento || 'San Salvador'}
                    </span>
                    <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                      {orden.ruta ? orden.ruta.substring(0, 26) + '...' : 'Ruta general'}
                    </span>
                  </div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
                  <StatusBadge estado={orden.estado} />
                  <button
                    type="button"
                    className={`btn btn-sm ${ordenAbierta === orden.id ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => toggleOrden(orden.id)}
                    title="Desplegar actividades y controles de la unidad"
                  >
                    {ordenAbierta === orden.id ? 'Cerrar' : 'Actividades'}
                  </button>
                  {isMecanico && (
                    <span style={{
                      fontSize: 9,
                      fontWeight: 800,
                      textTransform: 'uppercase',
                      letterSpacing: 0.5,
                      padding: '2px 8px',
                      borderRadius: 4,
                      background: esColaRecepcion(orden) ? 'rgba(249,115,22,0.14)' : 'rgba(134,153,46,0.14)',
                      color: esColaRecepcion(orden) ? 'var(--color-accent)' : 'var(--color-accent)',
                      border: `1px solid ${esColaRecepcion(orden) ? 'rgba(249,115,22,0.35)' : 'rgba(134,153,46,0.35)'}`
                    }}>
                      {esColaRecepcion(orden) ? 'Cola de recepción' : (orden.mecanicoAsignado === currentUser?.nombre ? 'Asignada a mí' : 'Apoyo asignado')}
                    </span>
                  )}
                </div>
              </div>

              <div className="order-card-body" style={{ flex: 1 }}>
                {ordenAbierta === orden.id ? (
                  <OrdenOperativa
                    orden={orden}
                    todasLasOrdenes={ordenes}
                    mecanicos={mecanicos}
                  />
                ) : (
                  <div style={{ fontSize: 12, color: 'var(--color-text-muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
                    <TbChevronRight /> Toca “Actividades” para desplegar el detalle de esta unidad
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {pendientesCargar > 0 && (
        <div style={{ display: 'flex', justifyContent: 'center', marginTop: 18 }}>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setVisibles(v => v + ORDENES_POR_PAGINA)}
            title={`Desplegar ${pendientesCargar} órdenes más (de la más nueva a la más vieja)`}
          >
            Cargar órdenes antiguas ({pendientesCargar})
          </button>
        </div>
      )}

      {ordenCertificado && (
        <InspectionCertificateModal
          isOpen={Boolean(ordenCertificado)}
          onClose={() => setOrdenCertificado(null)}
          orden={ordenCertificado}
        />
      )}
    </div>
  );
}
