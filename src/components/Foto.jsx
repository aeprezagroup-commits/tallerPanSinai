import { useEffect, useRef, useState } from 'react';

/**
 * <img> de foto con estado de carga visible.
 *
 * En conexiones lentas los espacios de foto se veían oscuros y vacíos hasta
 * que la imagen llegaba (o para siempre, si la URL fallaba). Ahora:
 *
 *  - mientras no se pinta: esqueleto animado DENTRO del propio hueco, sin
 *    cambiar el tamaño ni la estructura de la galería;
 *  - al cargar: el esqueleto desaparece (sin parpadeos);
 *  - si falla: se marca el hueco y queda el texto alternativo a la vista,
 *    en vez de un recuadro negro mudo;
 *  - loading="lazy" (por defecto): una galería no decodifica de golpe todas
 *    las fotos en una conexión lenta;
 *  - decoding="async": decodificar no congela la interfaz.
 *
 * `carga="eager"` se usa donde la imagen se imprime (ficha técnica y
 * certificado): con lazy, el navegador podría no cargarla antes de imprimir.
 *
 * `onAmpliar` convierte la foto en un botón con aspecto de zoom (clic o
 * Enter) que abre el visor ampliado con el mismo src.
 */
export default function Foto({ src, alt, className = '', style, carga = 'lazy', onAmpliar, ...resto }) {
  const ref = useRef(null);
  const [estado, setEstado] = useState('esperando');
  const ampliable = typeof onAmpliar === 'function';

  useEffect(() => {
    const img = ref.current;
    if (!img) return;
    // Si la imagen ya venía en caché, onLoad no vuelve a dispararse.
    setEstado(img.complete && img.naturalWidth > 0 ? 'lista' : 'esperando');
  }, [src]);

  const clases = [
    className,
    'foto-carga',
    estado === 'esperando' ? 'foto-carga--esperando' : '',
    estado === 'error' ? 'foto-carga--error' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <img
      ref={ref}
      src={src}
      alt={alt}
      className={clases}
      style={ampliable ? { cursor: 'zoom-in', ...style } : style}
      loading={carga}
      decoding="async"
      onLoad={() => setEstado('lista')}
      onError={() => setEstado('error')}
      onClick={onAmpliar}
      onKeyDown={ampliable
        ? (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onAmpliar();
          }
        }
        : undefined}
      role={ampliable ? 'button' : undefined}
      tabIndex={ampliable ? 0 : undefined}
      aria-label={ampliable ? `Ampliar ${alt || 'la foto'}` : undefined}
      {...resto}
    />
  );
}
