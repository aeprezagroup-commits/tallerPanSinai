import { Component } from 'react';
import { Link } from 'react-router-dom';
import { TbAlertTriangle, TbRefresh } from '../icons';

// Contención de fallos de render (SOC 2 CC7.2 / ISO 27001 A.8.14 —
// disponibilidad). Sin esta barrera, un error en cualquier ruta deja la
// pantalla en blanco y el usuario pierde toda la aplicación hasta recargar
// a mano. Aquí el fallo queda acotado a la ruta afectada y se ofrece una
// salida explícita (reintentar / recargar) sin tocar la sesión.
//
// Es class component a propósito: React sólo expone componentDidCatch en
// clases. Los errores de datos/async que ya se manejan con try/catch en
// cada página no llegan aquí — sólo los de render.
export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null, ruta: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    // Se registra en consola con el stack para diagnóstico. No se envía a
    // ningún servicio externo: evitaría filtrar datos de la aplicación.
    console.error('[ErrorBoundary] Error de render:', error, info?.componentStack);
    this.setState({ ruta: window.location.pathname });
  }

  reintentar = () => {
    this.setState({ error: null, ruta: null });
  };

  recargar = () => {
    window.location.reload();
  };

  render() {
    if (!this.state.error) return this.props.children;

    return (
      <div
        className="animate-fade-in"
        style={{
          minHeight: '60vh',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 14,
          textAlign: 'center',
          padding: 24
        }}
      >
        <TbAlertTriangle size={44} style={{ color: 'var(--color-danger, #ef4444)' }} />
        <h1 style={{ fontSize: 24, margin: 0 }}>Algo salió mal</h1>
        <p style={{ fontSize: 14, color: 'var(--color-text-secondary)', maxWidth: 440, margin: 0 }}>
          No se pudo mostrar esta sección
          {this.state.ruta ? ` (${this.state.ruta})` : ''}. Su sesión sigue activa.
        </p>
        <p style={{ fontSize: 12, color: 'var(--color-text-muted)', maxWidth: 440, margin: 0 }}>
          Si el problema persiste, recargue la página. El detalle del error quedó registrado en la consola.
        </p>
        <div style={{ display: 'flex', gap: 10, marginTop: 4, flexWrap: 'wrap', justifyContent: 'center' }}>
          <button type="button" className="btn btn-primary" onClick={this.reintentar}>
            <TbRefresh /> Reintentar
          </button>
          <button type="button" className="btn btn-secondary" onClick={this.recargar}>
            Recargar página
          </button>
          <Link to="/inicio" className="btn btn-secondary" onClick={this.reintentar}>
            Volver al inicio
          </Link>
        </div>
      </div>
    );
  }
}
