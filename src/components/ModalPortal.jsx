import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

// M11: contador global. Sin él, si un modal exterior se cierra antes que
// uno interior, el overflow restaurado por el exterior pisaba el del
// interior y la página quedaba sin scroll.
let modalesAbiertos = 0;
let overflowPrevio = '';

export default function ModalPortal({ children }) {
  const [mounted] = useState(() => typeof document !== 'undefined');

  useEffect(() => {
    if (modalesAbiertos === 0) {
      overflowPrevio = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    modalesAbiertos += 1;
    return () => {
      modalesAbiertos = Math.max(0, modalesAbiertos - 1);
      if (modalesAbiertos === 0) {
        document.body.style.overflow = overflowPrevio;
      }
    };
  }, []);

  if (!mounted || typeof document === 'undefined') return null;
  return createPortal(children, document.body);
}
