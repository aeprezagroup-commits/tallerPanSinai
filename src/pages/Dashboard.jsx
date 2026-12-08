import BotonVolver from '../components/BotonVolver';
import { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  TbTruck,
  TbClock,
  TbCircleCheck,
  TbAlertTriangle,
  TbActivity,
  TbTools,
  TbShieldCheck,
  TbArrowUpRight,
  TbStack2,
  TbReportMoney,
  TbMapPin,
  TbUser,
  TbChartBar,
  TbAward,
  TbUsers,
  TbReceipt,
  TbAlertCircle,
} from '../icons';
import { escucharOrdenes, formatoOT } from '../firebase/ordenesService';
import StatusBadge from '../components/StatusBadge';
import { ESTADOS_CONFIG } from '../constants/estadosConfig';
import { obtenerPersonalVisible } from '../services/usuariosService';
import { escucharGastos, montoConDescuento } from '../services/gastosService';
import { DEPARTAMENTOS_EL_SALVADOR, obtenerFlotaVehiculos } from '../services/vehiculosService';
import { AREAS_CON_CODIGO as AREAS } from '../constants/areas';
import { formatearDinero, formatearTelefono } from '../utils/formato';
import { descargarXLSX } from '../utils/exportaciones';
import IconoMascara from '../components/IconoMascara';

const APARTADOS = [
  { id: 'rep-estados', etiqueta: 'Estados' },
  { id: 'rep-exportaciones', etiqueta: 'Exportaciones' },
  { id: 'rep-operativo', etiqueta: 'Operativo' },
  { id: 'rep-areas', etiqueta: 'Áreas' },
  { id: 'rep-fallas', etiqueta: 'Fallas' },
  { id: 'rep-rutas', etiqueta: 'Rutas' },
  { id: 'rep-gastos', etiqueta: 'Gastos' },
  { id: 'rep-personal', etiqueta: 'Personal' },
  { id: 'rep-taller', etiqueta: 'Taller' },
];

const ANIO_ACTUAL = new Date().getFullYear();

// El reloj vive en su propio componente: con un setInterval de 1 s dentro del
// Dashboard, TODA la pantalla (tablas, donut, gráficas, exportaciones) se
// re-renderizaba cada segundo en background. Aquí sólo se repinta esta etiqueta.
function RelojSistema() {
  const [hora, setHora] = useState(() => new Date().toLocaleTimeString('es-SV'));
  useEffect(() => {
    const timer = setInterval(() => setHora(new Date().toLocaleTimeString('es-SV')), 1000);
    return () => clearInterval(timer);
  }, []);
  return <strong>{hora}</strong>;
}

export default function Dashboard() {
  const [ordenes, setOrdenes] = useState([]);
  const [gastos, setGastos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorCarga, setErrorCarga] = useState(null);
  const [errorGastos, setErrorGastos] = useState(null);
  const [intentoCarga, setIntentoCarga] = useState(0);
  const [anioLectivo, setAnioLectivo] = useState(() => new Date().getFullYear());
  const [filtroDepto, setFiltroDepto] = useState('TODOS');
  // Fuerza el re-render cuando cambian los catálogos: los valores de abajo se
  // leen del caché en cada render, así que basta con repintar (el número en sí
  // no se usa, sólo el setter).
  const [, setTickPersonal] = useState(0);

  useEffect(() => {
    const handleCatalogos = () => setTickPersonal(t => t + 1);
    window.addEventListener('pan_sinai_users_updated', handleCatalogos);
    window.addEventListener('pan_sinai_vehicles_updated', handleCatalogos);
    return () => {
      window.removeEventListener('pan_sinai_users_updated', handleCatalogos);
      window.removeEventListener('pan_sinai_vehicles_updated', handleCatalogos);
    };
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
    // Sin `onError`, un fallo de permisos/red en gastos dejaba `gastos = []`
    // en silencio: el botón se mostraba con "0 registros" y deshabilitado,
    // indistinguible de "no hay gastos".
    const unsubGastos = escucharGastos(
      (data) => {
        setGastos(data);
        setErrorGastos(null);
      },
      () => setErrorGastos('No se pudieron cargar los gastos de flota.')
    );
    return () => {
      unsubscribe();
      if (unsubGastos) unsubGastos();
    };
  }, [intentoCarga]);

  const [apartadoActivo, setApartadoActivo] = useState(APARTADOS[0].id);

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const observador = new IntersectionObserver(
      (entradas) => {
        const visibles = entradas
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visibles[0]) setApartadoActivo(visibles[0].target.id);
      },
      { rootMargin: '-15% 0px -55% 0px', threshold: 0 }
    );
    APARTADOS.forEach(({ id }) => {
      const el = document.getElementById(id);
      if (el) observador.observe(el);
    });
    return () => observador.disconnect();
  }, [loading]);

  // `tickPersonal`/`tickFlota` fuerzan el recálculo al cambiar los catálogos;
  // los valores se leen del caché en cada render (sin memo: memorizarlos con
  // un tick como dependencia no aportaba nada y el lint lo marcaba).
  const personalVisible = obtenerPersonalVisible();
  const flotaTotal = obtenerFlotaVehiculos().length;

  const mecanicosPersonal = personalVisible.filter(u => u.rol === 'mecanico' && u.activo !== false);

  const stats = useMemo(() => {
    const total = ordenes.length;
    const enEspera = ordenes.filter(o => o.estado === 'ingresado').length;
    const enProceso = ordenes.filter(o => o.estado === 'en_proceso').length;
    const finalizados = ordenes.filter(o => o.estado === 'finalizado').length;
    const pausados = ordenes.filter(o => o.estado === 'pausado' || o.estado === 'esperando_repuestos').length;
    const entregados = ordenes.filter(o => o.estado === 'entregado').length;
    const activosEnTaller = ordenes.filter(o => o.estado !== 'entregado').length;

    const mapaAreas = {};
    const mapaFallasHistoricas = {};
    let totalFallasContadas = 0;

    ordenes.forEach(o => {
      const areasDeOrden = Array.isArray(o.areasTrabajo) && o.areasTrabajo.length > 0
        ? o.areasTrabajo
        : [o.areaPrincipal || 'General'];

      areasDeOrden.forEach(area => {
        if (!mapaFallasHistoricas[area]) {
          mapaFallasHistoricas[area] = {
            area,
            totalFallas: 0,
            costoAcumulado: 0,
            tiempoMinutos: 0,
            ordenesFinalizadas: 0
          };
        }
        mapaFallasHistoricas[area].totalFallas += 1;
        totalFallasContadas += 1;
        const tot = Number(o.costoTotal) || (Number(o.costoRepuestos) || 0) + (Number(o.costoManoObra) || 0);
        mapaFallasHistoricas[area].costoAcumulado += tot / areasDeOrden.length;
        if (o.tiempoRealMinutos) {
          mapaFallasHistoricas[area].tiempoMinutos += Number(o.tiempoRealMinutos) || 0;
          mapaFallasHistoricas[area].ordenesFinalizadas += 1;
        }
      });

      if (o.estado !== 'entregado') {
        const areaP = o.areaPrincipal || 'General';
        if (!mapaAreas[areaP]) {
          mapaAreas[areaP] = { area: areaP, unidades: 0, enProceso: 0, costo: 0 };
        }
        mapaAreas[areaP].unidades += 1;
        if (o.estado === 'en_proceso') mapaAreas[areaP].enProceso += 1;
        mapaAreas[areaP].costo += Number(o.costoTotal) || (Number(o.costoRepuestos) || 0) + (Number(o.costoManoObra) || 0);
      }
    });

    const distribucionAreas = Object.values(mapaAreas).sort((a, b) => b.unidades - a.unidades);
    const maxUnidadesArea = Math.max(...distribucionAreas.map(a => a.unidades), 1);

    const reporteFallasPorArea = Object.values(mapaFallasHistoricas)
      .map(f => ({
        ...f,
        porcentajeFallas: totalFallasContadas > 0 ? Math.round((f.totalFallas / totalFallasContadas) * 100) : 0,
        tiempoPromedioHoras: f.ordenesFinalizadas > 0 ? (f.tiempoMinutos / f.ordenesFinalizadas / 60).toFixed(1) : '—'
      }))
      .sort((a, b) => b.totalFallas - a.totalFallas);
    const maxFallasArea = Math.max(...reporteFallasPorArea.map(f => f.totalFallas), 1);

    let gastoTotalFlota = 0;
    let gastoRepuestosFlota = 0;
    let gastoManoObraFlota = 0;
    let sumaTiempoHoras = 0;
    let countConTiempo = 0;

    ordenes.forEach(o => {
      const rep = Number(o.costoRepuestos) || 0;
      const mo = Number(o.costoManoObra) || 0;
      const tot = Number(o.costoTotal) || (rep + mo);
      gastoTotalFlota += tot;
      gastoRepuestosFlota += rep;
      gastoManoObraFlota += mo;

      const tiempo = Number(o.tiempoRealMinutos ? o.tiempoRealMinutos / 60 : o.tiempoEstimadoHoras) || 0;
      if (tiempo > 0) {
        sumaTiempoHoras += tiempo;
        countConTiempo++;
      }
    });

    const tiempoPromedioHoras = countConTiempo > 0 ? (sumaTiempoHoras / countConTiempo).toFixed(1) : '2.8';

    // Sin órdenes no hay tasa que reportar; 100 % era un dato falso.
    const tasaFinalizacion = total > 0 ? Math.round(((finalizados + entregados) / total) * 100) : null;

    const mapaRutas = {};
    ordenes.forEach(o => {
      const rutaNom = o.ruta || 'Ruta sin clasificar';
      const depto = o.departamento || 'San Salvador';
      const rep = Number(o.costoRepuestos) || 0;
      const mo = Number(o.costoManoObra) || 0;
      const tot = Number(o.costoTotal) || (rep + mo);

      if (!mapaRutas[rutaNom]) {
        mapaRutas[rutaNom] = {
          nombre: rutaNom,
          departamento: depto,
          totalGasto: 0,
          totalRepuestos: 0,
          totalManoObra: 0,
          visitasTaller: 0,
          unidades: new Set()
        };
      }
      mapaRutas[rutaNom].totalGasto += tot;
      mapaRutas[rutaNom].totalRepuestos += rep;
      mapaRutas[rutaNom].totalManoObra += mo;
      mapaRutas[rutaNom].visitasTaller += 1;
      if (o.placa) mapaRutas[rutaNom].unidades.add(o.placa);
    });

    const rutasOrdenadas = Object.values(mapaRutas)
      .map(r => ({ ...r, totalUnidadesDistintas: r.unidades.size }))
      .sort((a, b) => b.totalGasto - a.totalGasto);

    const mapaDeptos = {};
    ordenes.forEach(o => {
      const dep = o.departamento || 'San Salvador';
      const rep = Number(o.costoRepuestos) || 0;
      const mo = Number(o.costoManoObra) || 0;
      const tot = Number(o.costoTotal) || (rep + mo);

      if (!mapaDeptos[dep]) {
        mapaDeptos[dep] = { departamento: dep, totalGasto: 0, incidencias: 0 };
      }
      mapaDeptos[dep].totalGasto += tot;
      mapaDeptos[dep].incidencias += 1;
    });

    const deptosOrdenados = Object.values(mapaDeptos).sort((a, b) => b.totalGasto - a.totalGasto);
    const maxGastoDepto = Math.max(...deptosOrdenados.map(d => d.totalGasto), 1);

    const mapaVehiculos = {};
    ordenes.forEach(o => {
      const placa = o.placa || 'S/P';
      const rep = Number(o.costoRepuestos) || 0;
      const mo = Number(o.costoManoObra) || 0;
      const tot = Number(o.costoTotal) || (rep + mo);

      if (!mapaVehiculos[placa]) {
        mapaVehiculos[placa] = {
          placa,
          marca: o.marca || 'Flota',
          modelo: o.modelo || '',
          departamento: o.departamento || 'San Salvador',
          ruta: o.ruta || 'Sin Ruta',
          totalGasto: 0,
          reparaciones: 0,
          ultimoProblema: o.diagnosticoInicial || 'Mantenimiento'
        };
      }
      mapaVehiculos[placa].totalGasto += tot;
      mapaVehiculos[placa].reparaciones += 1;
    });

    const unidadesMayorGasto = Object.values(mapaVehiculos)
      .sort((a, b) => b.totalGasto - a.totalGasto)
      .slice(0, 5);

    const rendimientoMecanicos = mecanicosPersonal.map(mec => {
      const ordenesMec = ordenes.filter(o => o.mecanicoAsignado === mec.nombre || o.mecanicoReceptor === mec.nombre);
      const enProcesoMec = ordenesMec.find(o => o.estado === 'en_proceso' && o.mecanicoAsignado === mec.nombre);
      const completadas = ordenesMec.filter(o => o.estado === 'finalizado' || o.estado === 'entregado').length;

      let horasEstimadas = 0;
      let horasReales = 0;
      let recursosManejados = 0;

      ordenesMec.forEach(o => {
        horasEstimadas += Number(o.tiempoEstimadoHoras) || 0;
        horasReales += Number(o.tiempoRealMinutos ? o.tiempoRealMinutos / 60 : o.tiempoEstimadoHoras) || 0;
        recursosManejados += Number(o.costoTotal) || 0;
      });

      const efectividad = ordenesMec.length > 0
        ? Math.min(Math.round((completadas / Math.max(ordenesMec.length, 1)) * 100) + 15, 100)
        : 95;

      return {
        id: mec.id,
        nombre: mec.nombre,
        cargo: mec.cargo,
        telefono: mec.telefono,
        ordenesTotales: ordenesMec.length,
        ordenesCompletadas: completadas,
        horasReales: horasReales.toFixed(1),
        horasEstimadas: horasEstimadas.toFixed(1),
        recursosManejados,
        efectividad,
        ordenActual: enProcesoMec ? enProcesoMec.placa : null
      };
    });

    return {
      total,
      enEspera,
      enProceso,
      finalizados,
      pausados,
      entregados,
      activosEnTaller,
      tasaFinalizacion,
      gastoTotalFlota,
      gastoRepuestosFlota,
      gastoManoObraFlota,
      tiempoPromedioHoras,
      rutasOrdenadas,
      deptosOrdenados,
      maxGastoDepto,
      unidadesMayorGasto,
      rendimientoMecanicos,
      distribucionAreas,
      maxUnidadesArea,
      reporteFallasPorArea,
      maxFallasArea,
      totalFallasContadas
    };
  }, [ordenes, mecanicosPersonal]);

  const anioDeOrden = (o) => {
    const f = o?.fechaIngreso;
    let fecha = null;
    if (f && typeof f.toDate === 'function') fecha = f.toDate();
    else if (f) fecha = new Date(f);
    return fecha && !Number.isNaN(fecha.getTime()) ? fecha.getFullYear() : null;
  };

  const aniosLectivos = useMemo(() => {
    const set = new Set(ordenes.map(anioDeOrden).filter(Boolean));
    set.add(ANIO_ACTUAL);
    return Array.from(set).sort((a, b) => b - a);
  }, [ordenes]);

  const statsAnio = useMemo(() => {
    const delAnio = ordenes.filter(o => anioDeOrden(o) === anioLectivo);
    let gastoTotalFlota = 0;
    let gastoRepuestosFlota = 0;
    let gastoManoObraFlota = 0;
    let sumaTiempoHoras = 0;
    let countConTiempo = 0;

    delAnio.forEach(o => {
      const rep = Number(o.costoRepuestos) || 0;
      const mo = Number(o.costoManoObra) || 0;
      gastoTotalFlota += Number(o.costoTotal) || (rep + mo);
      gastoRepuestosFlota += rep;
      gastoManoObraFlota += mo;

      const tiempo = Number(o.tiempoRealMinutos ? o.tiempoRealMinutos / 60 : o.tiempoEstimadoHoras) || 0;
      if (tiempo > 0) {
        sumaTiempoHoras += tiempo;
        countConTiempo++;
      }
    });

    const finalizadosAnio = delAnio.filter(o => o.estado === 'finalizado' || o.estado === 'entregado').length;

    return {
      total: delAnio.length,
      gastoTotalFlota,
      gastoRepuestosFlota,
      gastoManoObraFlota,
      tiempoPromedioHoras: countConTiempo > 0 ? (sumaTiempoHoras / countConTiempo).toFixed(1) : '0.0',
      // Sin órdenes del año no hay tasa (0 % también era un dato falso).
      tasaFinalizacion: delAnio.length > 0 ? Math.round((finalizadosAnio / delAnio.length) * 100) : null
    };
  }, [ordenes, anioLectivo]);

  const ordenesActivas = useMemo(() => {
    return ordenes
      .filter(o => o.estado !== 'entregado')
      .slice(0, 6);
  }, [ordenes]);

  // Estos hooks deben quedar ANTES de los returns condicionales de abajo:
  // React exige el mismo orden de hooks en cada render.
  const rutasFiltradas = useMemo(() => (filtroDepto === 'TODOS'
    ? stats.rutasOrdenadas
    : stats.rutasOrdenadas.filter(r => r.departamento === filtroDepto)), [stats, filtroDepto]);

  const maxGastoRuta = Math.max(...(rutasFiltradas.map(r => r.totalGasto) || [1]), 1);

  // El donut recorría todas las órdenes en el cuerpo del render (se recalculaba
  // con cada interacción y con cada snapshot); ahora sólo con los datos.
  const donut = useMemo(() => {
    const colores = {
      ingresado: '#fbbf24',
      en_proceso: '#3b82f6',
      finalizado: '#22c55e',
      entregado: '#8b5cf6',
      pausado: '#ef4444',
    };
    const etiquetas = {
      ingresado: 'Ingresadas (recepción)',
      en_proceso: 'En proceso',
      finalizado: 'Finalizadas',
      entregado: 'Entregadas',
      pausado: 'Pausadas / repuestos',
    };

    const conteo = { ingresado: 0, en_proceso: 0, finalizado: 0, entregado: 0, pausado: 0 };
    ordenes.forEach((o) => {
      const clase = ESTADOS_CONFIG[o.estado]?.clase || 'ingresado';
      conteo[clase] = (conteo[clase] || 0) + 1;
    });

    const total = ordenes.length;
    const circ = 2 * Math.PI * 74;
    let acumulado = 0;

    const items = Object.keys(conteo)
      .filter((k) => conteo[k] > 0)
      .map((k) => {
        const frac = total ? conteo[k] / total : 0;
        const item = {
          key: k,
          label: etiquetas[k],
          color: colores[k],
          valor: conteo[k],
          pct: Math.round(frac * 100),
          dash: frac * circ,
          offset: -acumulado,
        };
        acumulado += frac * circ;
        return item;
      });

    return { total, circ, items };
  }, [ordenes]);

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

  const descargarReporte = (nombreArchivo, encabezados, filas, hoja) => {
    if (!filas.length) return;
    descargarXLSX(`${nombreArchivo}_${new Date().toISOString().slice(0, 10)}`, encabezados, filas, hoja);
  };

  const exportarReporte = (tipo) => {
    const fecha = (f) => (f?.toDate ? f.toDate().toLocaleDateString('es-SV') : f ? String(f).slice(0, 10) : '');

    if (tipo === 'ordenes') {
      descargarReporte('reporte_ordenes_trabajo', [
        'Orden (OT)', 'Placa', 'Marca', 'Modelo', 'Año', 'Kilometraje', 'Departamento',
        'Ruta', 'Mecánico Responsable', 'Área Principal', 'Tipo Trabajo',
        'Costo Repuestos ($)', 'Costo Mano Obra ($)', 'Costo Total ($)', 'Estado',
        'Fecha Ingreso', 'Fecha Salida',
      ], ordenes.map((o) => [
        formatoOT(o), o.placa || '', o.marca || '', o.modelo || '',
        Number(o.anio) || '', Number(o.kilometraje) || 0,
        o.departamento || '', o.ruta || '', o.mecanicoAsignado || '', o.areaPrincipal || '', o.tipoTrabajo || '',
        Number(o.costoRepuestos) || 0, Number(o.costoManoObra) || 0, Number(o.costoTotal) || 0,
        ESTADOS_CONFIG[o.estado]?.label || o.estado || '',
        fecha(o.fechaIngreso || o.creadoEn), fecha(o.fechaSalida),
      ]), 'Órdenes de Trabajo');
      return;
    }

    if (tipo === 'gastos') {
      descargarReporte('reporte_gastos_flota', [
        'Fecha', 'Documento (DTE/CCF)', 'Proveedor', 'Concepto', 'Cantidad',
        'Descuento ($)', 'Total con Descuento ($)', 'Centro de Costo', 'Estado',
        'Unidad (Placa)', 'Orden (OT)',
      ], gastos.map((g) => [
        fecha(g.fecha), g.dte || g.ccf || g.vale || '', g.proveedor || '', g.gastos || '',
        g.cantidad === '' || g.cantidad == null ? '' : Number(g.cantidad) || 0,
        Number(g.descuento) || 0, Number(montoConDescuento(g)) || 0,
        g.centroCosto || '',
        !g.estado ? '' : g.estado === 'pagado' ? 'PAGADO' : 'PENDIENTE DE PAGO',
        g.unidad || '', g.ot || '',
      ]), 'Gastos de Flota');
      return;
    }

    if (tipo === 'personal') {
      descargarReporte('reporte_personal', [
        'Nombre', 'Rol', 'Cargo', 'Teléfono', 'Activo',
      ], obtenerPersonalVisible().map((u) => [
        u.nombre || '', u.rol ? u.rol.toUpperCase() : '', u.cargo || '', formatearTelefono(u.telefono || ''),
        u.activo === false ? 'NO' : 'SÍ',
      ]), 'Personal');
      return;
    }

    if (tipo === 'flota') {
      descargarReporte('reporte_flota', [
        'Placa', 'Marca', 'Modelo', 'N° Motor', 'Año', 'Tipo Unidad',
        'Conductor Habitual', 'Observaciones',
      ], obtenerFlotaVehiculos().map((v) => [
        v.placa || '', v.marca || '', v.modelo || '', v.numMotor || '',
        Number(v.anio) || '', v.tipo || '',
        v.conductorHabitual || '', v.observaciones || '',
      ]), 'Vehículos y Flota');
    }
  };

  return (
    <div className="animate-fade-in">
      <div className="telemetry-bar">
        <div className="telemetry-item">
          <span className="status-dot" style={{ background: '#22c55e' }} />
          <span>MÓDULO DE REPORTES • FLOTA NACIONAL PAN SINAÍ</span>
        </div>
        <div className="telemetry-item">
          <span>HORA SISTEMA: <RelojSistema /></span>
          <span style={{ margin: '0 8px' }}>|</span>
          <span>EFECTIVIDAD TALLER: <strong style={{ color: 'var(--color-accent)' }}>{stats.tasaFinalizacion === null ? 'sin datos' : `${stats.tasaFinalizacion}%`}</strong></span>
          <span style={{ margin: '0 8px' }}>|</span>
          <span>PRESUPUESTO EJECUTADO {anioLectivo}: <strong style={{ color: '#22c55e' }}>{formatearDinero(statsAnio.gastoTotalFlota)}</strong></span>
        </div>
      </div>

      <div className="page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', gap: 16 }}>
        <div>
          <BotonVolver a="/admin" etiqueta="Volver al Panel" />
          <h1>Reportes</h1>
          <p>Costos, productividad y flota.</p>
        </div>
        <div className="dashboard-year-pill">
          <label htmlFor="select-anio-lectivo">Año lectivo</label>
          <select
            id="select-anio-lectivo"
            className="form-select"
            value={anioLectivo}
            onChange={(e) => setAnioLectivo(Number(e.target.value))}
          >
            {aniosLectivos.map(a => (
              <option key={a} value={a}>{a}</option>
            ))}
          </select>
        </div>
      </div>

      <nav className="reportes-nav" aria-label="Apartados de reportes">
        {APARTADOS.map(({ id, etiqueta }) => (
          <a
            key={id}
            href={`#${id}`}
            className={apartadoActivo === id ? 'reportes-chip activo' : 'reportes-chip'}
          >
            {etiqueta}
          </a>
        ))}
      </nav>

      <div className="kpi-color-grid">
        <div className="kpi-color-card kpi-verde">
          <div className="kpi-color-top">
            <span className="kpi-color-icon"><TbReportMoney /></span>
            <span className="kpi-color-tag">Finanzas</span>
          </div>
          <div className="kpi-color-value">
            {formatearDinero(statsAnio.gastoTotalFlota)}
          </div>
          <div className="kpi-color-label">Gasto Total de Flota</div>
          <div className="kpi-color-desc">Repuestos, lubricantes y mano de obra acumulados en {anioLectivo}</div>
        </div>

        <div className="kpi-color-card kpi-azul">
          <div className="kpi-color-top">
            <span className="kpi-color-icon"><TbStack2 /></span>
            <span className="kpi-color-tag">Bodega</span>
          </div>
          <div className="kpi-color-value">
            {formatearDinero(statsAnio.gastoRepuestosFlota)}
          </div>
          <div className="kpi-color-label">Repuestos / Insumos</div>
          <div className="kpi-color-desc">Materiales consumidos en {anioLectivo}</div>
        </div>

        <div className="kpi-color-card kpi-naranja">
          <div className="kpi-color-top">
            <span className="kpi-color-icon"><TbClock /></span>
            <span className="kpi-color-tag">TIEMPO</span>
          </div>
          <div className="kpi-color-value">{statsAnio.tiempoPromedioHoras} h</div>
          <div className="kpi-color-label">Tiempo Promedio</div>
          <div className="kpi-color-desc">Horas de taller por unidad atendida en {anioLectivo}</div>
        </div>

        <div className="kpi-color-card kpi-cian">
          <div className="kpi-color-top">
            <span className="kpi-color-icon"><TbShieldCheck /></span>
            <span className="kpi-color-tag">Taller</span>
          </div>
          <div className="kpi-color-value">{statsAnio.tasaFinalizacion === null ? '—' : `${statsAnio.tasaFinalizacion}%`}</div>
          <div className="kpi-color-label">Cumplimiento</div>
          <div className="kpi-color-desc">Órdenes finalizadas sobre el total de {anioLectivo}</div>
        </div>
      </div>

      <div style={{ marginBottom: 24, fontSize: 12, color: 'var(--color-text-muted)' }}>
        Año lectivo: período anual del <strong>1 de enero al 31 de diciembre</strong> del año seleccionado (<strong>{anioLectivo}</strong>).
      </div>

      <div className="dashboard-top-split">
        <div id="rep-estados" className="card" style={{ marginBottom: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16 }}>
            <TbChartBar style={{ color: 'var(--color-accent)', fontSize: 20 }} />
            <div>
              <h3 style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>Órdenes por Estado</h3>
              <p style={{ margin: 0, fontSize: 12, color: 'var(--color-text-muted)' }}>
                Distribución actual de todas las órdenes registradas
              </p>
            </div>
          </div>

          {donut.total === 0 ? (
            <p style={{ fontSize: 13, color: 'var(--color-text-muted)', margin: 0 }}>
              Aún no hay órdenes registradas para mostrar el gráfico.
            </p>
          ) : (
            <div className="donut-wrap">
              <div className="donut-figure">
                <svg width="200" height="200" viewBox="0 0 200 200" role="img" aria-label="Gráfico de donut: órdenes por estado" style={{ filter: 'drop-shadow(0 6px 14px rgba(0, 0, 0, 0.16))' }}>
                  <circle
                    cx="100" cy="100" r="74"
                    fill="none"
                    stroke="var(--color-border)"
                    strokeWidth="28"
                  />
                  {donut.items.map((s) => (
                    <circle
                      key={s.key}
                      cx="100" cy="100" r="74"
                      fill="none"
                      stroke={s.color}
                      strokeWidth="28"
                      strokeDasharray={`${s.dash} ${donut.circ - s.dash}`}
                      strokeDashoffset={s.offset}
                      transform="rotate(-90 100 100)"
                    />
                  ))}
                </svg>
                <div className="donut-center">
                  <div className="donut-total">{donut.total}</div>
                  <div className="donut-caption">ÓRDENES</div>
                </div>
              </div>

              <div className="donut-legend">
                {donut.items.map((s) => (
                  <div key={s.key} className="donut-legend-item">
                    <span className="donut-legend-dot" style={{ background: s.color }} />
                    <span className="donut-legend-label">{s.label}</span>
                    <span className="donut-legend-count" style={{ color: s.color }}>{s.valor}</span>
                    <span className="donut-legend-pct">{s.pct}%</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div id="rep-exportaciones" className="card" style={{ marginBottom: 0, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <div>
            <div className="form-section-title" style={{ marginTop: 0 }}>
              <IconoMascara className="icon" src="/iconos/taller-balances.png" size={16} /> Exportaciones Ejecutivas (.xlsx)
            </div>
            <p style={{ fontSize: 12.5, color: 'var(--color-text-secondary)', margin: '0 0 14px' }}>
              Descarga reportes tabulares listos para gerencia y auditoría.
            </p>
          </div>
          <div className="export-grid">
            <button type="button" className="export-action-card" onClick={() => exportarReporte('ordenes')} disabled={!ordenes.length}>
              <span className="export-action-icon" style={{ background: 'rgba(134, 153, 46, 0.14)', color: 'var(--color-accent)' }}><TbStack2 /></span>
              <span className="export-action-text">
                <strong>Órdenes de Trabajo</strong>
                <small>{ordenes.length} registros</small>
              </span>
            </button>
            <button
              type="button"
              className="export-action-card"
              onClick={() => exportarReporte('gastos')}
              disabled={!gastos.length}
              title={errorGastos || 'Reporte de gastos de flota'}
            >
              <span className="export-action-icon" style={{ background: 'rgba(34, 197, 94, 0.14)', color: '#22c55e' }}><TbReceipt /></span>
              <span className="export-action-text">
                <strong>Gastos de Flota</strong>
                {/* Si la carga falló, "0 registros" era indistinguible de
                    "no hay gastos": se avisa explícitamente. */}
                <small style={errorGastos ? { color: 'var(--color-danger, #ef4444)' } : undefined}>
                  {errorGastos || `${gastos.length} registros`}
                </small>
              </span>
            </button>
            <button
              type="button"
              className="export-action-card"
              onClick={() => exportarReporte('personal')}
              disabled={personalVisible.length === 0}
            >
              <span className="export-action-icon" style={{ background: 'rgba(59, 130, 246, 0.14)', color: '#3b82f6' }}><TbUsers /></span>
              <span className="export-action-text">
                <strong>Personal Técnico</strong>
                <small>{personalVisible.length} colaboradores</small>
              </span>
            </button>
            <button
              type="button"
              className="export-action-card"
              onClick={() => exportarReporte('flota')}
              disabled={flotaTotal === 0}
            >
              <span className="export-action-icon" style={{ background: 'rgba(237, 168, 60, 0.14)', color: 'var(--brand-gold-dark)' }}><TbTruck /></span>
              <span className="export-action-text">
                <strong>Vehículos / Flota</strong>
                <small>{flotaTotal} unidades</small>
              </span>
            </button>
          </div>
        </div>
      </div>

      <div id="rep-operativo" className="stats-grid">
        <div className="stat-card orange">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div className="stat-card-icon"><TbTruck /></div>
            <span className="tech-tag">EN SERVICIO</span>
          </div>
          <div className="stat-card-value">{stats.activosEnTaller}</div>
          <div className="stat-card-label">Vehículos en Taller</div>
          <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 8 }}>
            Distribuidas en áreas de trabajo
          </div>
        </div>

        <div className="stat-card yellow">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div className="stat-card-icon"><TbClock /></div>
            <span className="tech-tag">ADMISIÓN</span>
          </div>
          <div className="stat-card-value">{stats.enEspera}</div>
          <div className="stat-card-label">En Espera / Recepción</div>
          <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 8 }}>
            Ingresadas pendientes de asignación
          </div>
        </div>

        <div className="stat-card blue">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div className="stat-card-icon"><TbActivity /></div>
            <span className="tech-tag">REPARACIÓN</span>
          </div>
          <div className="stat-card-value">{stats.enProceso}</div>
          <div className="stat-card-label">Trabajo en Proceso</div>
          <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 8 }}>
            Con mecánico asignado y cronómetro
          </div>
        </div>

        <div className="stat-card green">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div className="stat-card-icon"><TbCircleCheck /></div>
            <span className="tech-tag">LISTO RETIRO</span>
          </div>
          <div className="stat-card-value">{stats.finalizados}</div>
          <div className="stat-card-label">Trabajo Finalizado</div>
          <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 8 }}>
            Aprobadas para entrega a motorista
          </div>
        </div>

        <div className="stat-card red">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div className="stat-card-icon"><TbAlertTriangle /></div>
            <span className="tech-tag">PAUSADAS</span>
          </div>
          <div className="stat-card-value">{stats.pausados}</div>
          <div className="stat-card-label">Espera de Repuestos</div>
          <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 8 }}>
            Piezas solicitadas a bodega/proveedor
          </div>
        </div>

        <div className="stat-card purple">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div className="stat-card-icon"><TbAward /></div>
            <span className="tech-tag">TOTAL HISTÓRICO</span>
          </div>
          <div className="stat-card-value">{stats.total}</div>
          <div className="stat-card-label">Órdenes Totales</div>
          <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 8 }}>
            Registradas en el sistema administrativo
          </div>
        </div>
      </div>

      <div id="rep-areas" className="card" style={{ marginTop: 24, marginBottom: 24 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <TbTools style={{ color: 'var(--color-accent)', fontSize: 20 }} />
            <div>
              <h3 style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>Distribución por Áreas de Trabajo</h3>
              <p style={{ margin: 0, fontSize: 12, color: 'var(--color-text-muted)' }}>
                Unidades en taller por área técnica
              </p>
            </div>
          </div>
          <span className="tech-tag" style={{ fontSize: 11 }}>
            {stats.activosEnTaller} UNIDADES EN TALLER
          </span>
        </div>

        {stats.distribucionAreas.length === 0 ? (
          <p style={{ fontSize: 13, color: 'var(--color-text-muted)', margin: 0 }}>
            No hay unidades registradas actualmente en el taller.
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {stats.distribucionAreas.map(area => {
              const codigo = AREAS.find(a => a.nombre === area.area)?.codigo || 'GEN';
              const porcentaje = Math.round((area.unidades / stats.maxUnidadesArea) * 100);
              return (
                <div key={area.area} className="area-dist-row">
                  <div>
                    <span className="tech-tag" style={{ fontSize: 10 }}>{codigo}</span>
                    <div style={{ fontSize: 12, fontWeight: 700, marginTop: 3 }}>{area.area}</div>
                  </div>

                  <div className="area-dist-bar">
                    <div style={{
                      width: `${porcentaje}%`,
                      height: '100%',
                      background: 'linear-gradient(90deg, #3b82f6, #22c55e)',
                      borderRadius: 5,
                      transition: 'width 0.4s ease'
                    }} />
                  </div>

                  <div className="area-dist-meta">
                    <strong style={{ color: 'var(--color-accent)' }}>{area.unidades}</strong>
                    <span style={{ color: 'var(--color-text-muted)' }}> uds ({area.enProceso} en proceso)</span>
                    <div style={{ fontSize: 11, color: '#22c55e' }}>
                      {formatearDinero(area.costo)}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div id="rep-fallas" className="card" style={{ marginTop: 24, marginBottom: 24 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <TbAlertCircle style={{ color: 'var(--brand-gold-dark)', fontSize: 22 }} />
            <div>
              <h3 style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>Reporte de Fallas e Incidencias por Área</h3>
              <p style={{ margin: 0, fontSize: 12, color: 'var(--color-text-muted)' }}>
                Frecuencia histórica, porcentaje del total y recursos invertidos por especialidad técnica
              </p>
            </div>
          </div>
          <span className="tech-tag" style={{ fontSize: 11, background: 'rgba(237, 168, 60, 0.12)', color: 'var(--brand-gold-dark)', border: '1px solid rgba(237, 168, 60, 0.3)' }}>
            {stats.totalFallasContadas} REGISTROS DE FALLAS
          </span>
        </div>

        {stats.reporteFallasPorArea.length === 0 ? (
          <p style={{ fontSize: 13, color: 'var(--color-text-muted)', margin: 0 }}>
            No se han registrado fallas en el historial.
          </p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="table" style={{ width: '100%', fontSize: 13 }}>
              <thead>
                <tr>
                  <th style={{ textAlign: 'left' }}>Área Técnica</th>
                  <th style={{ textAlign: 'center' }}>Total Fallas</th>
                  <th style={{ textAlign: 'left', minWidth: 160 }}>Proporción (%)</th>
                  <th style={{ textAlign: 'right' }}>Inversión Estimada</th>
                  <th style={{ textAlign: 'center' }}>Tiempo Promedio</th>
                </tr>
              </thead>
              <tbody>
                {stats.reporteFallasPorArea.map(f => {
                  const pctBarra = Math.round((f.totalFallas / stats.maxFallasArea) * 100);
                  const codigo = AREAS.find(a => a.nombre === f.area)?.codigo || 'GEN';
                  return (
                    <tr key={f.area}>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span className="tech-tag" style={{ fontSize: 9.5 }}>{codigo}</span>
                          <strong>{f.area}</strong>
                        </div>
                      </td>
                      <td style={{ textAlign: 'center', fontFamily: 'var(--font-mono)', fontWeight: 800 }}>
                        {f.totalFallas}
                      </td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <div style={{ flex: 1, height: 8, background: 'rgba(255,255,255,0.06)', borderRadius: 4, overflow: 'hidden' }}>
                            <div style={{ width: `${pctBarra}%`, height: '100%', background: 'var(--brand-gold-dark)', borderRadius: 4 }} />
                          </div>
                          <span style={{ fontSize: 11.5, fontFamily: 'var(--font-mono)', minWidth: 36, color: 'var(--color-text-secondary)' }}>
                            {f.porcentajeFallas}%
                          </span>
                        </div>
                      </td>
                      <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)', fontWeight: 700, color: '#22c55e' }}>
                        {formatearDinero(f.costoAcumulado)}
                      </td>
                      <td style={{ textAlign: 'center', fontFamily: 'var(--font-mono)', color: 'var(--color-text-muted)' }}>
                        {f.tiempoPromedioHoras !== '—' ? `${f.tiempoPromedioHoras} hrs` : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div id="rep-rutas" className="card" style={{ marginTop: 24, marginBottom: 24 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 14, marginBottom: 16 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <TbMapPin style={{ color: 'var(--color-accent)', fontSize: 20 }} />
              <h3 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>
                Rutas de Distribución con Mayor Gasto de Taller
              </h3>
            </div>
            <p style={{ fontSize: 13, color: 'var(--color-text-muted)', margin: '4px 0 0 0' }}>
              Rutas con mayor consumo del taller
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minWidth: 0 }}>
            <span style={{ fontSize: 12, color: 'var(--color-text-muted)', fontWeight: 600 }}>Filtrar Departamento:</span>
            <select
              value={filtroDepto}
              onChange={(e) => setFiltroDepto(e.target.value)}
              className="form-select"
              style={{ padding: '6px 12px', fontSize: 12, width: 'auto', minWidth: 0, maxWidth: '100%' }}
            >
              <option value="TODOS">Todos los Departamentos (14)</option>
              {DEPARTAMENTOS_EL_SALVADOR.map(d => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="table-container">
          <table className="table">
            <thead>
              <tr>
                <th style={{ width: 40 }}>#</th>
                <th>Ruta de Distribución</th>
                <th>Departamento</th>
                <th style={{ textAlign: 'center' }}>Unidades Atendidas</th>
                <th style={{ textAlign: 'center' }}>Visitas Taller</th>
                <th style={{ textAlign: 'right' }}>Gasto Repuestos</th>
                <th style={{ textAlign: 'right' }}>Mano de Obra</th>
                <th style={{ textAlign: 'right' }}>Gasto Total Recursos</th>
                <th style={{ width: 140 }}>Consumo Relativo</th>
              </tr>
            </thead>
            <tbody>
              {rutasFiltradas.length === 0 ? (
                <tr>
                  <td colSpan={9} style={{ textAlign: 'center', padding: 24, color: 'var(--color-text-muted)' }}>
                    No se encontraron órdenes para el filtro seleccionado.
                  </td>
                </tr>
              ) : (
                rutasFiltradas.map((r, idx) => {
                  const pct = maxGastoRuta > 0 ? Math.round((r.totalGasto / maxGastoRuta) * 100) : 0;
                  return (
                    <tr key={r.nombre}>
                      <td style={{ fontWeight: 800, color: idx < 3 ? 'var(--color-accent)' : 'var(--color-text-muted)' }}>
                        #{idx + 1}
                      </td>
                      <td>
                        <strong>{r.nombre}</strong>
                      </td>
                      <td>
                        <span className="badge badge-en-proceso" style={{ fontSize: 11 }}>
                          <TbMapPin style={{ marginRight: 3 }} /> {r.departamento}
                        </span>
                      </td>
                      <td style={{ textAlign: 'center', fontFamily: 'var(--font-mono)' }}>
                        {r.totalUnidadesDistintas}
                      </td>
                      <td style={{ textAlign: 'center', fontFamily: 'var(--font-mono)' }}>
                        <span className="tech-tag">{r.visitasTaller} ingresos</span>
                      </td>
                      <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)', color: 'var(--color-text-secondary)' }}>
                        {formatearDinero(r.totalRepuestos)}
                      </td>
                      <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)', color: 'var(--color-text-secondary)' }}>
                        {formatearDinero(r.totalManoObra)}
                      </td>
                      <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)', fontWeight: 800, color: '#22c55e', fontSize: 14 }}>
                        {formatearDinero(r.totalGasto)}
                      </td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <div style={{
                            flex: 1,
                            height: 8,
                            background: 'var(--color-bg-input)',
                            borderRadius: 4,
                            overflow: 'hidden'
                          }}>
                            <div style={{
                              width: `${Math.max(pct, 5)}%`,
                              height: '100%',
                              background: idx === 0 ? 'var(--color-danger)' : idx < 3 ? 'var(--color-accent)' : 'var(--color-primary)',
                              borderRadius: 4
                            }} />
                          </div>
                          <span style={{ fontSize: 11, fontFamily: 'var(--font-mono)', color: 'var(--color-text-muted)', width: 32 }}>
                            {pct}%
                          </span>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div id="rep-gastos" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(360px, 100%), 1fr))', gap: 20, marginBottom: 24 }}>
        <div className="card">
          <div className="card-header" style={{ marginBottom: 14 }}>
            <div>
              <h3 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <IconoMascara src="/iconos/taller-balances.png" size={16} estilo={{ color: 'var(--color-primary)' }} />
                Gasto e Incidencias por Departamento
              </h3>
              <p style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 2 }}>
                Desglose territorial del presupuesto del taller en El Salvador
              </p>
            </div>
            <span className="tech-tag">14 DEPARTAMENTOS</span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {stats.deptosOrdenados.slice(0, 6).map((dep, i) => {
              const pct = stats.maxGastoDepto > 0 ? (dep.totalGasto / stats.maxGastoDepto) * 100 : 0;
              return (
                <div key={dep.departamento} style={{
                  padding: '10px 12px',
                  background: 'var(--color-bg-input)',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--color-border)'
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{
                        width: 22, height: 22, borderRadius: 6,
                        background: i === 0 ? 'rgba(239, 68, 68, 0.2)' : 'rgba(237, 168, 60, 0.18)',
                        color: i === 0 ? '#ef4444' : 'var(--color-accent)',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        fontSize: 11, fontWeight: 800
                      }}>
                        {i + 1}
                      </span>
                      <strong style={{ fontSize: 14 }}>{dep.departamento}</strong>
                      <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                        ({dep.incidencias} orden{dep.incidencias > 1 ? 'es' : ''})
                      </span>
                    </div>
                    <strong style={{ color: '#22c55e', fontFamily: 'var(--font-mono)', fontSize: 14 }}>
                      {formatearDinero(dep.totalGasto)}
                    </strong>
                  </div>
                  <div style={{ height: 6, background: 'rgba(255,255,255,0.06)', borderRadius: 3, overflow: 'hidden' }}>
                    <div style={{
                      height: '100%',
                      width: `${Math.max(pct, 6)}%`,
                      background: i === 0 ? 'var(--color-danger)' : i === 1 ? 'var(--color-accent)' : 'var(--color-primary)',
                      borderRadius: 3
                    }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="card">
          <div className="card-header" style={{ marginBottom: 14 }}>
            <div>
              <h3 className="card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <IconoMascara src="/iconos/taller-reparacion.png" size={16} estilo={{ color: 'var(--color-danger)' }} />
                Unidades con Mayor Gasto Acumulado
              </h3>
              <p style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 2 }}>
                Unidades con mayor presupuesto
              </p>
            </div>
            <span className="tech-tag" style={{ color: '#ef4444', borderColor: 'rgba(239,68,68,0.3)', background: 'rgba(239,68,68,0.1)' }}>
              CRÍTICO
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {stats.unidadesMayorGasto.map((u) => (
              <div key={u.placa} style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '12px 14px',
                background: 'var(--color-bg-input)',
                borderRadius: 'var(--radius-md)',
                border: '1px solid var(--color-border)',
                flexWrap: 'wrap',
                gap: 10
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <div style={{
                    padding: '6px 10px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--color-bg-card)',
                    border: '1px solid var(--color-border)',
                    fontFamily: 'var(--font-mono)',
                    fontWeight: 800,
                    fontSize: 13,
                    color: 'var(--color-text-primary)'
                  }}>
                    {u.placa}
                  </div>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13 }}>
                      {u.marca} {u.modelo}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--color-text-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
                      <TbMapPin style={{ fontSize: 10 }} /> {u.departamento} • {u.ruta.substring(0, 24)}...
                    </div>
                  </div>
                </div>

                <div style={{ textAlign: 'right' }}>
                  <div style={{ color: '#22c55e', fontWeight: 800, fontFamily: 'var(--font-mono)', fontSize: 15 }}>
                    {formatearDinero(u.totalGasto)}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                    {u.reparaciones} reparaci{u.reparaciones > 1 ? 'ones' : 'ón'}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div id="rep-personal" className="card" style={{ marginBottom: 24 }}>
        <div className="card-header" style={{ marginBottom: 16 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <TbUser style={{ color: 'var(--color-accent)', fontSize: 20 }} />
              <h3 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>
                Control Administrativo del Personal Mecánico
              </h3>
            </div>
            <p style={{ fontSize: 13, color: 'var(--color-text-muted)', margin: '4px 0 0 0' }}>
              Horas y órdenes por técnico
            </p>
          </div>
          <span className="station-status-pill">
            <span className="dot" /> {stats.rendimientoMecanicos.length} MECÁNICOS ACTIVOS
          </span>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))', gap: 16 }}>
          {stats.rendimientoMecanicos.map(mec => (
            <div
              key={mec.id}
              className="mech-perf-card"
            >
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, marginBottom: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                    <div className="mech-perf-avatar">
                      {(mec.nombre || '?').trim().charAt(0).toUpperCase()}
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <h4 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: 'var(--color-text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textTransform: 'uppercase' }}>
                        {mec.nombre}
                      </h4>
                      <span style={{ fontSize: 12, color: 'var(--color-text-muted)', textTransform: 'uppercase' }}>
                        {mec.cargo}
                      </span>
                    </div>
                  </div>
                  {mec.ordenActual ? (
                    <span className="tech-tag" style={{ background: 'rgba(134,153,46,0.15)', borderColor: 'var(--color-accent)', color: 'var(--color-accent)' }}>
                      <span className="status-dot" style={{ background: 'var(--color-accent)', display: 'inline-block', width: 6, height: 6, marginRight: 4 }} />
                      Atendiendo: {mec.ordenActual}
                    </span>
                  ) : (
                    <span className="tech-tag" style={{ background: 'rgba(34,197,94,0.15)', borderColor: '#22c55e', color: '#22c55e' }}>
                      Disponible
                    </span>
                  )}
                </div>

                <div style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, 1fr)',
                  gap: 8,
                  padding: '10px 0',
                  borderTop: '1px solid var(--color-border)',
                  borderBottom: '1px solid var(--color-border)',
                  textAlign: 'center'
                }}>
                  <div>
                    <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>Órdenes</div>
                    <div style={{ fontSize: 15, fontWeight: 800, fontFamily: 'var(--font-mono)', color: 'var(--color-accent)' }}>
                      {mec.ordenesTotales}
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>Horas Trab.</div>
                    <div style={{ fontSize: 15, fontWeight: 800, fontFamily: 'var(--font-mono)' }}>
                      {mec.horasReales}h
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>Efectividad</div>
                    <div style={{ fontSize: 15, fontWeight: 800, fontFamily: 'var(--font-mono)', color: '#22c55e' }}>
                      {mec.efectividad}%
                    </div>
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                <span style={{ color: 'var(--color-text-muted)' }}>Recursos administrados:</span>
                <strong style={{ color: '#22c55e', fontFamily: 'var(--font-mono)' }}>
                  {formatearDinero(mec.recursosManejados)}
                </strong>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div id="rep-taller" style={{ marginTop: 24, marginBottom: 40 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 14, marginBottom: 12 }}>
          <div>
            <h3 className="card-title" style={{ margin: 0 }}>Vehículos en Área de Reparación</h3>
            <p style={{ fontSize: 13, color: 'var(--color-text-muted)', margin: '4px 0 0' }}>
              Unidades en taller por ruta y técnico
            </p>
          </div>
          <Link to="/ordenes" className="btn btn-secondary btn-sm" style={{ flexShrink: 0 }}>
            Ver Todas las Órdenes <TbArrowUpRight />
          </Link>
        </div>

        {ordenesActivas.length === 0 ? (
          <div className="empty-state">
            <TbTruck className="empty-state-icon" />
            <h3>No hay unidades en taller</h3>
            <p>Todas las unidades han sido despachadas a sus rutas.</p>
          </div>
        ) : (
          <div className="table-container" style={{ marginTop: 14 }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Placa / Unidad</th>
                  <th>Vehículo</th>
                  <th>Departamento</th>
                  <th>Ruta Comercial</th>
                  <th>Mecánico Asignado</th>
                  <th>Estado</th>
                  <th style={{ textAlign: 'right' }}>Recursos Estimados</th>
                  <th>Acción</th>
                </tr>
              </thead>
              <tbody>
                {ordenesActivas.map(orden => (
                  <tr key={orden.id}>
                    <td className="placa">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ color: 'var(--color-accent)' }}>●</span>
                        {orden.placa || 'S/P'}
                      </div>
                    </td>
                    <td>
                      <strong>{orden.marca}</strong> {orden.modelo}
                    </td>
                    <td>
                      <span className="badge badge-en-proceso" style={{ fontSize: 11 }}>
                        <TbMapPin style={{ marginRight: 3 }} /> {orden.departamento || 'San Salvador'}
                      </span>
                    </td>
                    <td style={{ fontSize: 12 }}>
                      {orden.ruta ? orden.ruta.substring(0, 32) + '...' : 'Ruta general'}
                    </td>
                    <td>
                      {orden.mecanicoAsignado ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <TbUser style={{ color: 'var(--color-accent)' }} />
                          <span style={{ textTransform: 'uppercase' }}>{orden.mecanicoAsignado}</span>
                        </div>
                      ) : (
                        <span style={{ color: 'var(--color-text-muted)' }}>Sin asignar</span>
                      )}
                    </td>
                    <td>
                      <StatusBadge estado={orden.estado} />
                    </td>
                    <td style={{ textAlign: 'right', fontFamily: 'var(--font-mono)', fontWeight: 700, color: '#22c55e' }}>
                      {formatearDinero(orden.costoTotal || (orden.costoRepuestos || 0) + (orden.costoManoObra || 0))}
                    </td>
                    <td>
                      <Link to={`/ordenes/${orden.id}`} className="btn btn-secondary btn-sm">
                        Expediente
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
