import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  TbTruck, TbList, TbClipboardList, TbPlus, TbTrash, TbDeviceFloppy,
  TbAlertCircle, TbRefresh, TbSearch,
} from '../icons';
import { useToast } from './ToastContext';
import useDatosSinGuardar from '../hooks/useDatosSinGuardar';
import { useAuth } from '../context/AuthContext';
import { DEPARTAMENTOS_EL_SALVADOR, obtenerEditorRutas } from '../services/vehiculosService';
import { obtenerEditorTareas } from '../services/catalogoTareasService';
import { AREAS_TRABAJO, AREAS_CON_CODIGO } from '../constants/areas';
import {
  guardarCatalogoRutas, guardarCatalogoAreas, guardarCatalogoTareas,
  estadoCatalogos, suscribirCatalogos,
} from '../services/catalogosService';

const PESTANAS = [
  { id: 'rutas', etiqueta: 'Rutas de camiones', icono: <TbTruck size={16} /> },
  { id: 'areas', etiqueta: 'Áreas del taller', icono: <TbList size={16} /> },
  { id: 'tareas', etiqueta: 'Tareas del checklist', icono: <TbClipboardList size={16} /> },
];

function copiaAreas() {
  return {
    areas: [...AREAS_TRABAJO],
    codigos: Object.fromEntries(AREAS_CON_CODIGO.map(c => [c.nombre, c.codigo])),
  };
}

function filasDeGrupo(grupo, area, editor) {
  if (grupo === 'mtto5000') {
    return editor.mantenimiento.lista5000.map((t, idx) => ({ ...t, origen: 'lista5000', idx }));
  }
  if (grupo === 'mtto20000') {
    return editor.mantenimiento.lista20000.map((t, idx) => ({ ...t, origen: 'lista20000', idx }));
  }
  const empresa = (editor.empresa[area] || []).map((texto, idx) => ({
    clave: `empresa:${idx}`,
    descripcion: texto,
    area,
    tiempoEstimadoMinutos: 60,
    origen: 'empresa',
    idx,
  }));
  const genericas = editor.genericas
    .map((t, idx) => ({ ...t, origen: 'generica', idx }))
    .filter(t => t.area === area);
  return [...empresa, ...genericas];
}

export default function PanelCatalogos({ soloRutas = false }) {
  const { currentUser } = useAuth();
  const { addToast, confirm } = useToast();

  const [pestana, setPestana] = useState('rutas');
  const [info, setInfo] = useState(estadoCatalogos());
  const [sucio, setSucio] = useState({ rutas: false, areas: false, tareas: false });
  const [guardando, setGuardando] = useState(false);

  const pestanas = soloRutas ? PESTANAS.filter(p => p.id === 'rutas') : PESTANAS;
  const pestanaActiva = pestanas.some(p => p.id === pestana) ? pestana : 'rutas';

  const [rutas, setRutas] = useState(() => obtenerEditorRutas());
  const [areas, setAreas] = useState(copiaAreas);
  const [tareas, setTareas] = useState(() => obtenerEditorTareas());

  const grupos = [
    { id: 'mtto5000', etiqueta: 'Mantenimiento · 5,000 km' },
    { id: 'mtto20000', etiqueta: 'Mantenimiento · 20,000 km' },
    ...AREAS_TRABAJO.map(a => ({ id: `rep:${a}`, etiqueta: `Reparación · ${a}` })),
  ];

  const [grupoSel, setGrupoSel] = useState('rep:Motor');
  const [busquedaTarea, setBusquedaTarea] = useState('');

  const grupoActual = grupos.some(g => g.id === grupoSel)
    ? grupoSel
    : (grupos[0]?.id || 'mtto5000');

  const reiniciar = useCallback(() => {
    setRutas(obtenerEditorRutas());
    setAreas(copiaAreas());
    setTareas(obtenerEditorTareas());
    setSucio({ rutas: false, areas: false, tareas: false });
  }, []);

  const sucioRef = useRef(sucio);
  useEffect(() => {
    sucioRef.current = sucio;
  }, [sucio]);

  useEffect(() => suscribirCatalogos((estado) => {
    setInfo(estado);
    const haySucio = Object.values(sucioRef.current).some(Boolean);
    if (!haySucio) reiniciar();
  }), [reiniciar]);

  const reiniciarPestana = (id) => {
    if (id === 'rutas') setRutas(obtenerEditorRutas());
    else if (id === 'areas') setAreas(copiaAreas());
    else if (id === 'tareas') setTareas(obtenerEditorTareas());
    setSucio(s => ({ ...s, [id]: false }));
  };

  const marcar = (quien) => setSucio(s => ({ ...s, [quien]: true }));

  const editarRuta = (i, valor) => {
    setRutas(r => {
      const vieja = r.predeterminadas[i];
      const predeterminadas = r.predeterminadas.map((x, j) => (j === i ? valor : x));
      const porDepartamento = Object.fromEntries(
        Object.entries(r.porDepartamento).map(([d, lista]) => [
          d,
          (Array.isArray(lista) ? lista : []).map(x => (x === vieja ? valor : x)),
        ]),
      );
      return { ...r, predeterminadas, porDepartamento };
    });
    marcar('rutas');
  };

  const eliminarRuta = async (i, valor) => {
    const confirmado = await confirm({
      title: '¿Eliminar la ruta?',
      message: `Se quitará "${valor}" del catálogo y de las rutas que la usen.`,
      confirmText: 'Sí, eliminar',
      cancelText: 'Cancelar',
      danger: true,
    });
    if (!confirmado) return;
    setRutas(r => ({
      ...r,
      predeterminadas: r.predeterminadas.filter((_, j) => j !== i),
      porDepartamento: Object.fromEntries(
        Object.entries(r.porDepartamento).map(([d, lista]) => [d, lista.filter(x => x !== valor)]),
      ),
    }));
    marcar('rutas');
  };

  const [nuevaRuta, setNuevaRuta] = useState('');
  const [nuevaRutaDepto, setNuevaRutaDepto] = useState('');

  // Cada ruta tiene UN departamento. Si una ruta quedó en varios (datos
  // antiguos), se muestra "Varios departamentos" hasta que se elija uno.
  const deptosDeRuta = (ruta) => Object.entries(rutas.porDepartamento)
    .filter(([, lista]) => Array.isArray(lista) && lista.includes(ruta))
    .map(([d]) => d);

  const asignarDeptoRuta = (ruta, depto) => {
    setRutas(r => {
      const porDepartamento = Object.fromEntries(
        Object.entries(r.porDepartamento).map(([d, lista]) => [
          d,
          (Array.isArray(lista) ? lista : []).filter(x => x !== ruta),
        ]),
      );
      if (depto) porDepartamento[depto] = [...(porDepartamento[depto] || []), ruta];
      return { ...r, porDepartamento };
    });
    marcar('rutas');
  };

  const agregarRuta = () => {
    const valor = nuevaRuta.trim();
    if (!valor) return;
    if (!nuevaRutaDepto) {
      addToast('Elija el departamento de la nueva ruta', 'warning');
      return;
    }
    if (rutas.predeterminadas.some(r => r.toLowerCase() === valor.toLowerCase())) {
      addToast('Esa ruta ya está en el catálogo', 'warning');
      return;
    }
    setRutas(r => ({
      ...r,
      predeterminadas: [...r.predeterminadas, valor],
      porDepartamento: {
        ...r.porDepartamento,
        [nuevaRutaDepto]: [...(r.porDepartamento[nuevaRutaDepto] || []), valor],
      },
    }));
    setNuevaRuta('');
    marcar('rutas');
  };

  const editarArea = (i, valor) => {
    setAreas(a => {
      const vieja = a.areas[i];
      const codigos = { ...a.codigos };
      if (valor !== vieja && codigos[vieja]) {
        codigos[valor] = codigos[vieja];
        delete codigos[vieja];
      }
      return { ...a, areas: a.areas.map((x, j) => (j === i ? valor : x)), codigos };
    });
    marcar('areas');
  };

  const editarCodigo = (nombre, valor) => {
    setAreas(a => ({ ...a, codigos: { ...a.codigos, [nombre]: valor } }));
    marcar('areas');
  };

  const eliminarArea = async (i, valor) => {
    const confirmado = await confirm({
      title: '¿Eliminar el área?',
      message: `Se quitará "${valor}" del catálogo. Las órdenes guardadas la conservan en su historial.`,
      confirmText: 'Sí, eliminar',
      cancelText: 'Cancelar',
      danger: true,
    });
    if (!confirmado) return;
    setAreas(a => ({ ...a, areas: a.areas.filter((_, j) => j !== i) }));
    marcar('areas');
  };

  const [nuevaArea, setNuevaArea] = useState('');
  const agregarArea = () => {
    const valor = nuevaArea.trim();
    if (!valor) return;
    if (areas.areas.some(a => a.toLowerCase() === valor.toLowerCase())) {
      addToast('Esa área ya está en el catálogo', 'warning');
      return;
    }
    setAreas(a => ({ ...a, areas: [...a.areas, valor] }));
    setNuevaArea('');
    marcar('areas');
  };

  const esReparacion = grupoActual.startsWith('rep:');
  const areaGrupo = esReparacion ? grupoActual.slice(4) : '';
  const filas = useMemo(() => {
    const lista = filasDeGrupo(grupoActual, areaGrupo, tareas);
    const q = busquedaTarea.trim().toLowerCase();
    return q ? lista.filter(f => (f.descripcion || '').toLowerCase().includes(q)) : lista;
  }, [grupoActual, areaGrupo, tareas, busquedaTarea]);

  const cambiarTarea = (fila, campo, valor) => {
    setTareas(prev => {
      const siguiente = { ...prev };
      if (fila.origen === 'lista5000') {
        siguiente.mantenimiento = {
          ...prev.mantenimiento,
          lista5000: prev.mantenimiento.lista5000.map((t, j) => (j === fila.idx ? { ...t, [campo]: valor } : t)),
        };
      } else if (fila.origen === 'lista20000') {
        siguiente.mantenimiento = {
          ...prev.mantenimiento,
          lista20000: prev.mantenimiento.lista20000.map((t, j) => (j === fila.idx ? { ...t, [campo]: valor } : t)),
        };
      } else if (fila.origen === 'empresa') {
        const lista = [...(prev.empresa[areaGrupo] || [])];
        lista[fila.idx] = valor;
        siguiente.empresa = { ...prev.empresa, [areaGrupo]: lista };
      } else {
        siguiente.genericas = prev.genericas.map((t, j) => (j === fila.idx ? { ...t, [campo]: valor } : t));
      }
      return siguiente;
    });
    marcar('tareas');
  };

  const eliminarTarea = async (fila) => {
    const confirmado = await confirm({
      title: '¿Eliminar la tarea?',
      message: `Se quitará "${fila.descripcion}" del catálogo. Las órdenes en curso conservan sus actividades.`,
      confirmText: 'Sí, eliminar',
      cancelText: 'Cancelar',
      danger: true,
    });
    if (!confirmado) return;
    setTareas(prev => {
      const siguiente = { ...prev };
      if (fila.origen === 'lista5000') {
        siguiente.mantenimiento = {
          ...prev.mantenimiento,
          lista5000: prev.mantenimiento.lista5000.filter((_, j) => j !== fila.idx),
        };
      } else if (fila.origen === 'lista20000') {
        siguiente.mantenimiento = {
          ...prev.mantenimiento,
          lista20000: prev.mantenimiento.lista20000.filter((_, j) => j !== fila.idx),
        };
      } else if (fila.origen === 'empresa') {
        const lista = (prev.empresa[areaGrupo] || []).filter((_, j) => j !== fila.idx);
        siguiente.empresa = { ...prev.empresa, [areaGrupo]: lista };
      } else {
        siguiente.genericas = prev.genericas.filter((_, j) => j !== fila.idx);
      }
      return siguiente;
    });
    marcar('tareas');
  };

  const [nuevaTarea, setNuevaTarea] = useState('');
  const [areaNuevaTarea, setAreaNuevaTarea] = useState('Motor');

  useDatosSinGuardar(
    Boolean(
      sucio.rutas || sucio.areas || sucio.tareas ||
      nuevaRuta.trim() || nuevaArea.trim() || nuevaTarea.trim()
    ),
    confirm
  );

  const agregarTarea = () => {
    const valor = nuevaTarea.trim();
    if (!valor) return;
    const sello = Date.now().toString(36);
    setTareas(prev => {
      if (esReparacion) {
        const lista = [...(prev.empresa[areaGrupo] || []), valor];
        return { ...prev, empresa: { ...prev.empresa, [areaGrupo]: lista } };
      }
      const tarea = {
        clave: grupoActual === 'mtto5000' ? `mtto5k-nuevo-${sello}` : `mtto20k-nuevo-${sello}`,
        descripcion: valor,
        area: areaNuevaTarea,
        tiempoEstimadoMinutos: 60,
      };
      if (grupoActual === 'mtto5000') {
        return { ...prev, mantenimiento: { ...prev.mantenimiento, lista5000: [...prev.mantenimiento.lista5000, tarea] } };
      }
      return { ...prev, mantenimiento: { ...prev.mantenimiento, lista20000: [...prev.mantenimiento.lista20000, tarea] } };
    });
    setNuevaTarea('');
    marcar('tareas');
  };

  const guardar = async () => {
    const pestanaActual = pestanas.find(p => p.id === pestanaActiva);
    const confirmado = await confirm({
      title: `¿Guardar el catálogo de ${pestanaActual.etiqueta.toLowerCase()}?`,
      message: 'Se aplican de inmediato en todo el sistema y quedan registrados en la bitácora.',
      confirmText: 'Sí, guardar',
      cancelText: 'Cancelar',
    });
    if (!confirmado) return;

    setGuardando(true);
    try {
      const por = currentUser?.nombre || 'Soporte';
      if (pestanaActiva === 'rutas') {
        const maestras = rutas.predeterminadas.map(r => r.trim()).filter(Boolean);
        if (maestras.length === 0) {
          addToast('Debe quedar al menos una ruta en el catálogo', 'warning');
          return;
        }
        const porDepartamento = Object.fromEntries(
          Object.entries(rutas.porDepartamento)
            .map(([d, lista]) => [d, (Array.isArray(lista) ? lista : []).filter(r => maestras.includes(r))]),
        );
        // Cada ruta debe tener departamento: sin él no aparece en ningún
        // formulario (ni en Personal ni en vehículos/órdenes).
        const sinDepto = maestras.filter(
          r => !Object.values(porDepartamento).some(lista => lista.includes(r)),
        );
        if (sinDepto.length > 0) {
          addToast(
            `Falta asignar departamento en ${sinDepto.length} ruta(s): ${sinDepto.slice(0, 3).join(', ')}${sinDepto.length > 3 ? '…' : ''}`,
            'warning',
          );
          return;
        }
        await guardarCatalogoRutas({ predeterminadas: maestras, porDepartamento, por });
      } else if (pestanaActiva === 'areas') {
        const lista = areas.areas.map(a => a.trim()).filter(Boolean);
        const codigos = Object.fromEntries(
          lista.map(n => [n, (areas.codigos[n] || '').trim()]),
        );
        await guardarCatalogoAreas({ areas: lista, codigos, por });
      } else {
        await guardarCatalogoTareas({ ...tareas, por });
      }
      reiniciarPestana(pestanaActiva);
      addToast(`Catálogo de ${pestanaActual.etiqueta.toLowerCase()} guardado`, 'success');
    } catch (e) {
      console.error('Error guardando el catálogo:', e);
      addToast(e?.message || 'No se pudo guardar el catálogo', 'error');
    } finally {
      setGuardando(false);
    }
  };

  const hayCambios = sucio[pestanaActiva];
  const puedeGuardar = hayCambios || info.origen !== 'firestore';  const caja = { background: 'var(--color-bg-secondary)', border: '1px solid var(--color-border)', borderRadius: 12 };

  return (
    <section style={{ ...caja, padding: '18px 18px 20px', marginBottom: 20 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 14 }}>
        <span style={{ width: 34, height: 34, borderRadius: 9, display: 'grid', placeItems: 'center', background: '#2fbf7126', color: '#2fbf71' }}>
          <TbList />
        </span>
        <div style={{ flex: 1, minWidth: 220 }}>
          <div style={{ fontSize: 15, fontWeight: 700, lineHeight: 1.2 }}>Catálogos del sistema</div>
          <div style={{ fontSize: 11.5, opacity: 0.65 }}>
            Rutas, áreas y tareas · {info.origen === 'firestore' ? 'guardados en la base' : 'valores de respaldo'}
            {info.actualizadoEn ? ` · última edición ${new Date(info.actualizadoEn).toLocaleString('es-SV')}` : ''}
          </div>
        </div>
        {hayCambios && (
          <span className="badge badge-pausado" style={{ fontSize: 10.5 }}>
            <TbAlertCircle size={12} style={{ marginRight: 5, verticalAlign: '-2px' }} />
            Cambios sin guardar
          </span>
        )}
        <button type="button" className="btn btn-sm" onClick={reiniciar} title="Deshacer cambios y volver a leer lo guardado">
          <TbRefresh size={14} /> Descartar
        </button>
        <button type="button" className="btn btn-sm btn-success" onClick={guardar} disabled={guardando || !puedeGuardar}>
          <TbDeviceFloppy size={14} /> {guardando ? 'Guardando…' : 'Guardar cambios'}
        </button>
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
        {pestanas.map(p => (
          <button
            key={p.id}
            type="button"
            className={`btn btn-sm ${pestanaActiva === p.id ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => setPestana(p.id)}
          >
            {p.icono} <span style={{ marginLeft: 6 }}>{p.etiqueta}</span>
          </button>
        ))}
      </div>

      {pestanaActiva === 'rutas' && (
        <div>
          <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 4 }}>
            RUTAS Y SU DEPARTAMENTO ({rutas.predeterminadas.length})
          </div>
          <div style={{ fontSize: 11.5, opacity: 0.65, marginBottom: 10 }}>
            Cada ruta pertenece a un departamento. Al asignar zona en Personal, y al elegir la
            ruta en vehículos y órdenes, sólo se listan las rutas de ese departamento.
          </div>

          <div style={{
            display: 'flex', gap: 7, alignItems: 'center', fontSize: 10.5, fontWeight: 800,
            textTransform: 'uppercase', letterSpacing: 0.6, color: 'var(--color-text-muted)',
            padding: '0 2px 6px',
          }}>
            <span style={{ flex: '1 1 180px' }}>Ruta</span>
            <span style={{ flex: '0 1 200px' }}>Departamento</span>
            <span style={{ width: 30 }} />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 7, maxHeight: 340, overflowY: 'auto', paddingRight: 4 }}>
            {rutas.predeterminadas.map((ruta, i) => {
              const deptos = deptosDeRuta(ruta);
              const valorDepto = deptos.length === 1 ? deptos[0] : (deptos.length > 1 ? '__VARIOS__' : '');
              return (
                <div key={`ruta-${i}`} style={{ display: 'flex', gap: 7, alignItems: 'center', flexWrap: 'wrap' }}>
                  <input
                    className="form-input"
                    value={ruta}
                    onChange={e => editarRuta(i, e.target.value)}
                    aria-label={`Ruta ${i + 1}`}
                    style={{ flex: '1 1 180px' }}
                  />
                  <select
                    className="form-select"
                    value={valorDepto}
                    onChange={e => { if (e.target.value !== '__VARIOS__') asignarDeptoRuta(ruta, e.target.value); }}
                    aria-label={`Departamento de ${ruta}`}
                    style={{ flex: '0 1 200px' }}
                  >
                    <option value="">— Sin departamento —</option>
                    {deptos.length > 1 && (
                      <option value="__VARIOS__">{`Varios departamentos (${deptos.length})`}</option>
                    )}
                    {DEPARTAMENTOS_EL_SALVADOR.map(d => <option key={d} value={d}>{d}</option>)}
                  </select>
                  <button type="button" className="btn btn-sm btn-danger" onClick={() => eliminarRuta(i, ruta)} title="Eliminar ruta">
                    <TbTrash size={14} />
                  </button>
                </div>
              );
            })}
            {rutas.predeterminadas.length === 0 && (
              <div style={{ fontSize: 12, opacity: 0.6 }}>No hay rutas en el catálogo.</div>
            )}
          </div>

          <div style={{ display: 'flex', gap: 7, marginTop: 10, flexWrap: 'wrap' }}>
            <input
              className="form-input"
              placeholder="Nueva ruta de camiones…"
              value={nuevaRuta}
              onChange={e => setNuevaRuta(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); agregarRuta(); } }}
              style={{ flex: '1 1 180px' }}
            />
            <select
              className="form-select"
              value={nuevaRutaDepto}
              onChange={e => setNuevaRutaDepto(e.target.value)}
              aria-label="Departamento de la nueva ruta"
              style={{ flex: '0 1 200px' }}
            >
              <option value="">— Departamento —</option>
              {DEPARTAMENTOS_EL_SALVADOR.map(d => <option key={d} value={d}>{d}</option>)}
            </select>
            <button type="button" className="btn btn-sm btn-primary" onClick={agregarRuta}>
              <TbPlus size={14} /> Agregar
            </button>
          </div>
        </div>
      )}

      {pestanaActiva === 'areas' && (
        <div>
          <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 8 }}>
            ÁREAS DEL TALLER ({areas.areas.length})
          </div>
          <div style={{ fontSize: 11.5, opacity: 0.65, marginBottom: 10 }}>
            Aparecen en las órdenes, en los filtros de reportes y agrupan las tareas de reparación.
            El código corto es la etiqueta del Dashboard.
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7, maxHeight: 340, overflowY: 'auto', paddingRight: 4 }}>
            {areas.areas.map((area, i) => (
              <div key={`area-${i}`} style={{ display: 'flex', gap: 7, alignItems: 'center' }}>
                <input
                  className="form-input"
                  value={area}
                  onChange={e => editarArea(i, e.target.value)}
                  aria-label={`Área ${i + 1}`}
                  style={{ flex: 1 }}
                />
                <input
                  className="form-input"
                  value={areas.codigos[area] || ''}
                  onChange={e => editarCodigo(area, e.target.value)}
                  placeholder="CÓD."
                  aria-label={`Código de ${area}`}
                  maxLength={5}
                  style={{ width: 84, textAlign: 'center' }}
                />
                <button type="button" className="btn btn-sm btn-danger" onClick={() => eliminarArea(i, area)} title="Eliminar área">
                  <TbTrash size={14} />
                </button>
              </div>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 7, marginTop: 10 }}>
            <input
              className="form-input"
              placeholder="Nueva área del taller…"
              value={nuevaArea}
              onChange={e => setNuevaArea(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); agregarArea(); } }}
            />
            <button type="button" className="btn btn-sm btn-primary" onClick={agregarArea}>
              <TbPlus size={14} /> Agregar
            </button>
          </div>
        </div>
      )}

      {pestanaActiva === 'tareas' && (
        <div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
            <select
              className="form-select"
              value={grupoActual}
              onChange={e => { setGrupoSel(e.target.value); setBusquedaTarea(''); }}
              style={{ minWidth: 240 }}
            >
              {grupos.map(g => <option key={g.id} value={g.id}>{g.etiqueta}</option>)}
            </select>
            <div className="search-input-wrapper" style={{ flex: 1, minWidth: 200 }}>
              <TbSearch size={15} />
              <input
                placeholder="Buscar tarea…"
                value={busquedaTarea}
                onChange={e => setBusquedaTarea(e.target.value)}
              />
            </div>
          </div>

          <div style={{ fontSize: 11.5, opacity: 0.65, marginBottom: 8 }}>
            {esReparacion
              ? `Tareas precargadas para el área ${areaGrupo}. Se cargan al elegir "Fallas o daños" en una orden.`
              : `Lista oficial del servicio de ${grupoActual === 'mtto5000' ? '5,000' : '20,000'} km. Se cargan al elegir "Mantenimiento programado" en una orden.`}
            {' '}Total: {filas.length}.
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 7, maxHeight: 330, overflowY: 'auto', paddingRight: 4 }}>
            {filas.map((fila) => (
              <div key={`${fila.origen}-${fila.idx}-${fila.clave}`} style={{ display: 'flex', gap: 7, alignItems: 'center' }}>
                <input
                  className="form-input"
                  value={fila.descripcion || ''}
                  onChange={e => cambiarTarea(fila, 'descripcion', e.target.value)}
                  aria-label="Descripción de la tarea"
                />
                {!esReparacion && (
                  <select
                    className="form-select"
                    value={fila.area || AREAS_TRABAJO[0]}
                    onChange={e => cambiarTarea(fila, 'area', e.target.value)}
                    aria-label="Área de la tarea"
                    style={{ width: 165 }}
                  >
                    {AREAS_TRABAJO.map(a => <option key={a} value={a}>{a}</option>)}
                  </select>
                )}
                <input
                  className="form-input"
                  type="number"
                  min="0"
                  step="5"
                  value={fila.tiempoEstimadoMinutos ?? 60}
                  onChange={e => cambiarTarea(fila, 'tiempoEstimadoMinutos', Number(e.target.value))}
                  aria-label="Tiempo estimado en minutos"
                  title="Tiempo estimado (minutos)"
                  style={{ width: 78, textAlign: 'center' }}
                />
                <button type="button" className="btn btn-sm btn-danger" onClick={() => eliminarTarea(fila)} title="Eliminar tarea">
                  <TbTrash size={14} />
                </button>
              </div>
            ))}
            {filas.length === 0 && (
              <div style={{ fontSize: 12, opacity: 0.6 }}>No hay tareas en este grupo.</div>
            )}
          </div>

          <div style={{ display: 'flex', gap: 7, marginTop: 10, flexWrap: 'wrap' }}>
            <input
              className="form-input"
              placeholder="Nueva tarea…"
              value={nuevaTarea}
              onChange={e => setNuevaTarea(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); agregarTarea(); } }}
              style={{ flex: 1, minWidth: 200 }}
            />
            {!esReparacion && (
              <select
                className="form-select"
                value={areaNuevaTarea}
                onChange={e => setAreaNuevaTarea(e.target.value)}
                style={{ width: 165 }}
                aria-label="Área de la tarea nueva"
              >
                {AREAS_TRABAJO.map(a => <option key={a} value={a}>{a}</option>)}
              </select>
            )}
            <button type="button" className="btn btn-sm btn-primary" onClick={agregarTarea}>
              <TbPlus size={14} /> Agregar
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
