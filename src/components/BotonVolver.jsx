import { useNavigate } from 'react-router-dom';
import { TbArrowLeft } from '../icons';
import { useToast } from './ToastContext';
import { navegarProtegido } from '../hooks/useDatosSinGuardar';

export default function BotonVolver({ a, etiqueta = 'Volver', titulo, margen = true }) {
  const navigate = useNavigate();
  const { confirm } = useToast();

  // B2: con destino explícito se pasa por navegarProtegido (pregunta si hay
  // datos sin guardar). Sin destino, navigate(-1) dispara popstate y
  // GuardiaSalida se encarga del aviso.
  const volver = () => {
    if (!a) {
      navigate(-1);
      return;
    }
    navegarProtegido({ navigate, destino: a, confirmar: confirm });
  };

  return (
    <button
      type="button"
      onClick={volver}
      className="btn btn-secondary"
      style={margen ? { marginBottom: 10 } : undefined}
      title={titulo || etiqueta}
    >
      <TbArrowLeft /> {etiqueta}
    </button>
  );
}
