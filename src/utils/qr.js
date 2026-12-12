// Generación local de códigos QR.
//
// Antes la placa del vehículo se enviaba a api.qrserver.com (un tercero sin
// acuerdo de confidencialidad), es decir, datos de negocio fuera de la
// infraestructura controlada. Aquí se calcula en el propio navegador y no
// sale ningún dato por la red.
//
// qrcode-generator pesa ~11 kB gzip y se importa de forma DINÁMICA: sólo se
// descarga cuando alguien abre el modal de QR, así que no afecta la carga
// inicial ni el chunk de Administración.

export const QR_VERSION = '1.0.0';

/**
 * Dibuja el texto indicado como QR y devuelve una data URL PNG lista para
 * pintarse en un <img> o imprimir.
 *
 * @param {string} texto  Contenido del código (p. ej. "PANSINAI:ABC123")
 * @param {{ tamano?: number, margen?: number, correccion?: 'L'|'M'|'Q'|'H' }} [opciones]
 * @returns {Promise<string>} data URL (image/png)
 */
export async function generarQrDataURL(texto, opciones = {}) {
  const { tamano = 200, margen = 4, correccion = 'M' } = opciones;

  const { default: qrcode } = await import('qrcode-generator');
  const qr = qrcode(0, correccion);
  qr.addData(String(texto ?? ''));
  qr.make();

  const modulos = qr.getModuleCount();
  const total = modulos + margen * 2;

  // Escala entera: así cada módulo cae sobre píxeles exactos y el código
  // sale nítido al imprimir (una escala fraccionaria lo borra).
  const escala = Math.max(1, Math.floor(tamano / total));
  const lado = total * escala;

  const canvas = document.createElement('canvas');
  canvas.width = lado;
  canvas.height = lado;
  const ctx = canvas.getContext('2d');

  // Fondo blanco siempre: los lectores necesitan contraste, aunque el modal
  // esté en modo oscuro.
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, lado, lado);

  ctx.fillStyle = '#000000';
  for (let fila = 0; fila < modulos; fila++) {
    for (let col = 0; col < modulos; col++) {
      if (!qr.isDark(fila, col)) continue;
      ctx.fillRect((col + margen) * escala, (fila + margen) * escala, escala, escala);
    }
  }

  return canvas.toDataURL('image/png');
}
