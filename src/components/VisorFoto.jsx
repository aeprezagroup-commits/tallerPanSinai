import { useEffect, useState } from 'react';
import ModalPortal from './ModalPortal';
import { TbX, TbZoomIn, TbZoomOut } from '../icons';

/**
 * Visor ampliado: se abre al hacer clic en cualquier foto de unidad u orden.
 *
 * - clic en la foto → se hace grande (2,5x) sobre el punto pulsado;
 *   otro clic → vuelve al tamaño normal;
 * - botones + / − para ampliar y reducir a gusto;
 * - Esc, la X o el fondo cierran.
 */
export default function VisorFoto({ src, titulo, onCerrar }) {
  const [zoom, setZoom] = useState(1);
  const [origen, setOrigen] = useState('50% 50%');

  // Cerrar siempre vuelve la foto al tamaño normal: así la próxima que se
  // abra empieza grande de nuevo.
  const cerrar = () => {
    setZoom(1);
    setOrigen('50% 50%');
    onCerrar();
  };

  useEffect(() => {
    const alEsc = (e) => {
      if (e.key !== 'Escape') return;
      setZoom(1);
      setOrigen('50% 50%');
      onCerrar();
    };
    window.addEventListener('keydown', alEsc);
    return () => window.removeEventListener('keydown', alEsc);
  }, [onCerrar]);

  if (!src) return null;

  const alternarZoom = (e) => {
    if (zoom > 1) {
      setZoom(1);
      setOrigen('50% 50%');
      return;
    }
    const r = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * 100;
    const y = ((e.clientY - r.top) / r.height) * 100;
    setOrigen(`${x.toFixed(1)}% ${y.toFixed(1)}%`);
    setZoom(2.5);
  };

  const acercar = () => setZoom((z) => Math.min(6, +(z * 1.6).toFixed(2)));
  const alejar = () => setZoom((z) => (z / 1.6 <= 1.1 ? 1 : +(z / 1.6).toFixed(2)));

  return (
    <ModalPortal>
      <div
        className="modal-overlay"
        onClick={cerrar}
        role="dialog"
        aria-modal="true"
        aria-label={titulo || 'Foto ampliada'}
      >
        <div className="modal" style={{ maxWidth: 940 }} onClick={(e) => e.stopPropagation()}>
          <div className="modal-header">
            <h3 className="modal-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <TbZoomIn /> {titulo || 'Foto'}
            </h3>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={alejar}
                disabled={zoom <= 1}
                aria-label="Reducir"
                title="Reducir"
              >
                <TbZoomOut />
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={acercar}
                disabled={zoom >= 6}
                aria-label="Ampliar"
                title="Ampliar"
              >
                <TbZoomIn />
              </button>
              <button type="button" className="modal-close" onClick={cerrar} aria-label="Cerrar">
                <TbX />
              </button>
            </div>
          </div>

          <div className="modal-body" style={{ padding: 12, background: '#000', overflow: 'hidden' }}>
            <img
              src={src}
              alt={titulo || 'Foto'}
              onClick={alternarZoom}
              style={{
                width: '100%',
                maxHeight: '74vh',
                objectFit: 'contain',
                display: 'block',
                borderRadius: 8,
                cursor: zoom > 1 ? 'zoom-out' : 'zoom-in',
                transform: `scale(${zoom})`,
                transformOrigin: origen,
                transition: 'transform 0.18s ease',
              }}
            />
          </div>

          <div style={{ padding: '8px 14px', fontSize: 11.5, color: 'var(--color-text-muted)', textAlign: 'center' }}>
            Clic en la foto para hacerla grande · Esc para cerrar
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
