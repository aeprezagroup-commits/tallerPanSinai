import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  TbCircleCheck,
  TbAlertCircle,
  TbAlertTriangle,
  TbInfoCircle,
  TbX,
  TbTrash
} from '../icons';
import ModalPortal from './ModalPortal';
import { ToastContext } from './ToastContext';

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const [confirmDialog, setConfirmDialog] = useState(null);
  const confirmResolveRef = useRef(null);

  const removeToast = useCallback((id) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  }, []);

  const addToast = useCallback((message, type = 'info', duration = 4200, title = null) => {
    const id = Date.now() + Math.random();
    const tipo = ['success', 'error', 'warning', 'info'].includes(type) ? type : 'info';
    const newToast = {
      id,
      message,
      type: tipo,
      duration,
      title
    };

    setToasts(prev => {
      const sinRepetidos = prev.filter(t => !(t.message === message && t.type === tipo));
      const maximos = typeof window !== 'undefined' && window.innerWidth <= 640 ? 2 : 3;
      const slice = sinRepetidos.length >= maximos ? sinRepetidos.slice(-(maximos - 1)) : sinRepetidos;
      return [...slice, newToast];
    });

    if (duration > 0) {
      setTimeout(() => {
        removeToast(id);
      }, duration);
    }
  }, [removeToast]);

  const confirm = useCallback(({
    title = '¿Confirmar acción requerida?',
    message = '¿Estás seguro de continuar con esta operación?',
    confirmText = 'Confirmar',
    cancelText = 'Cancelar',
    danger = false,
    icon = null,
    input = null
  }) => {
    return new Promise((resolve) => {
      // Si ya hay un diálogo pendiente, la promesa anterior se resuelve
      // en false antes de sobreescribir el slot; así ningún flujo queda
      // colgado esperando un resolver que nunca llegará.
      if (confirmResolveRef.current) {
        const anterior = confirmResolveRef.current;
        confirmResolveRef.current = null;
        anterior(false);
      }
      confirmResolveRef.current = resolve;
      setConfirmDialog({
        title,
        message,
        confirmText,
        cancelText,
        danger,
        icon,
        input,
        inputValor: ''
      });
    });
  }, []);

  const handleConfirmAction = () => {
    if (confirmResolveRef.current) {
      if (confirmDialog?.input) {
        const valor = String(confirmDialog.inputValor || '').trim();
        const minimo = confirmDialog.input.minLength || 1;
        if (valor.length < minimo) return;
        confirmResolveRef.current(valor);
      } else {
        confirmResolveRef.current(true);
      }
      confirmResolveRef.current = null;
    }
    setConfirmDialog(null);
  };

  const handleConfirmInputChange = (e) => {
    setConfirmDialog(prev => (prev ? { ...prev, inputValor: e.target.value } : prev));
  };

  const handleCancelAction = () => {
    if (confirmResolveRef.current) {
      confirmResolveRef.current(false);
      confirmResolveRef.current = null;
    }
    setConfirmDialog(null);
  };

  useEffect(() => {
    if (!confirmDialog) return;

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        handleCancelAction();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [confirmDialog]);

  // Avisos publicados por servicios que no pueden usar useToast (AuthProvider
  // vive fuera de este provider): se traducen en un toast para que un fallo
  // silencioso —como no poder vincular la cuenta segura— sea visible.
  useEffect(() => {
    const avisar = (e) => {
      const detalle = e?.detail;
      if (detalle) addToast(String(detalle), 'warning', 12000);
    };
    window.addEventListener('pan_sinai_auth_warning', avisar);
    return () => window.removeEventListener('pan_sinai_auth_warning', avisar);
  }, [addToast]);

  const defaultTitles = {
    success: 'Operación Exitosa',
    error: 'Error de Validación / Sistema',
    warning: 'Atención Requerida',
    info: 'Notificación del Sistema'
  };

  const icons = {
    success: <TbCircleCheck size={20} />,
    error: <TbAlertCircle size={20} />,
    warning: <TbAlertTriangle size={20} />,
    info: <TbInfoCircle size={20} />
  };

  // El valor del contexto se memoiza: sin esto, cada toast y cada diálogo de
  // confirmación creaba un objeto nuevo y re-renderizaba todos los consumidores
  // (Layout, Sidebar, ControlSesion y todas las páginas).
  const contexto = useMemo(() => ({ addToast, confirm }), [addToast, confirm]);

  return (
    <ToastContext.Provider value={contexto}>
      {children}

      {createPortal(
        <aside className="toast-container" aria-live="polite" aria-atomic="true">
          {toasts.map(toast => (
            <div
              key={toast.id}
              className={`toast-card toast-${toast.type} animate-slide-left`}
              role="status"
            >
              <div className="toast-accent-bar" />
              <div className="toast-icon-wrap">
                {icons[toast.type]}
              </div>
              <div className="toast-body">
                <span className="toast-title">
                  {toast.title || defaultTitles[toast.type]}
                </span>
                <p className="toast-message">{toast.message}</p>
              </div>
              <button
                type="button"
                className="toast-close-btn"
                onClick={() => removeToast(toast.id)}
                aria-label="Cerrar notificación"
              >
                <TbX size={15} />
              </button>
              {toast.duration > 0 && (
                <div className="toast-progress-track">
                  <div
                    className="toast-progress-fill"
                    style={{ animationDuration: `${toast.duration}ms` }}
                  />
                </div>
              )}
            </div>
          ))}
        </aside>,
        document.body
      )}

      {confirmDialog && (
        <ModalPortal>
          <div
            className="confirm-modal-backdrop"
            onClick={handleCancelAction}
            role="presentation"
          >
            <div
              className="confirm-modal-box animate-scale-in"
              onClick={e => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-labelledby="confirm-modal-title"
            >
              <div className={`confirm-modal-badge ${confirmDialog.danger ? 'is-danger' : 'is-warning'}`}>
                {confirmDialog.icon || (
                  confirmDialog.danger ? <TbTrash size={28} /> : <TbAlertTriangle size={28} />
                )}
              </div>
              <div className="confirm-modal-content">
                <h3 id="confirm-modal-title" className="confirm-modal-title">
                  {confirmDialog.title}
                </h3>
                <p className="confirm-modal-text">
                  {confirmDialog.message}
                </p>
                {confirmDialog.input && (
                  <div style={{ marginTop: 12, textAlign: 'left' }}>
                    <label
                      htmlFor="confirm-modal-input"
                      style={{ display: 'block', fontSize: 12, fontWeight: 700, marginBottom: 6, color: 'var(--color-text-primary)' }}
                    >
                      {confirmDialog.input.label || 'Justificación *'}
                    </label>
                    <textarea
                      id="confirm-modal-input"
                      className="form-textarea"
                      rows={confirmDialog.input.rows || 3}
                      placeholder={confirmDialog.input.placeholder || 'Detalle el motivo de esta acción...'}
                      value={confirmDialog.inputValor}
                      onChange={handleConfirmInputChange}
                      style={{ width: '100%', resize: 'vertical' }}
                      autoFocus
                    />
                    <span style={{ fontSize: 11, color: 'var(--color-text-muted)', display: 'block', marginTop: 4 }}>
                      Obligatorio: el comentario quedará guardado y visible en la bitácora.
                    </span>
                  </div>
                )}
              </div>
              <div className="confirm-modal-actions">
                <button
                  type="button"
                  className="btn btn-secondary confirm-btn-cancel"
                  onClick={handleCancelAction}
                >
                  {confirmDialog.cancelText}
                </button>
                <button
                  type="button"
                  className={`btn ${confirmDialog.danger ? 'btn-danger' : 'btn-primary'} confirm-btn-action`}
                  onClick={handleConfirmAction}
                  disabled={Boolean(confirmDialog.input) && (confirmDialog.inputValor || '').trim().length < (confirmDialog.input.minLength || 1)}
                  autoFocus={!confirmDialog.input}
                >
                  {confirmDialog.confirmText}
                </button>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}
    </ToastContext.Provider>
  );
}
