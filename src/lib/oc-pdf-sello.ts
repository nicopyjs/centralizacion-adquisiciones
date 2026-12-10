import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { pdfDeOC } from "@/lib/defontana";

/**
 * Agrega al PDF de la OC (el de Defontana) un recuadro «Pedido: INT-100» en el
 * espacio libre de la tabla de cabecera, bajo «FORMA PAGO» (en la fila de
 * «MONEDA»). Las coordenadas salen del PDF de Defontana en tamaño carta (612 × 792
 * pt, medidas con el origen arriba a la izquierda); si la hoja fuera de otro
 * tamaño, o algo falla, se devuelve el PDF original sin tocar.
 */
export async function estamparPedido(pdf: Buffer, folio: string): Promise<Buffer> {
  try {
    const doc = await PDFDocument.load(pdf);
    const pagina = doc.getPages()[0];
    const { width, height } = pagina.getSize();
    if (Math.abs(width - 612) > 2 || Math.abs(height - 792) > 2) return pdf;
    const negrita = await doc.embedFont(StandardFonts.HelveticaBold);
    const rojo = rgb(0.78, 0.05, 0.05);
    // La fila de «MONEDA» va de 265.5 a 276 (desde arriba); el texto parte en x = 310,
    // igual que las etiquetas «FORMA PAGO», «VENCIMIENTO», etc., y el recuadro queda
    // centrado en la fila sin tocar los bordes de la tabla.
    const centro = 270.9;
    const alto = 10;
    const tamano = 8;
    const texto = `PEDIDO:  ${folio.toUpperCase()}`;
    const ancho = negrita.widthOfTextAtSize(texto, tamano) + 7;
    pagina.drawRectangle({
      x: 306.5,
      y: height - centro - alto / 2,
      width: ancho,
      height: alto,
      borderColor: rojo,
      borderWidth: 0.9,
    });
    pagina.drawText(texto, {
      x: 310,
      y: height - centro - tamano * 0.36,
      size: tamano,
      font: negrita,
      color: rojo,
    });
    return Buffer.from(await doc.save());
  } catch (err) {
    console.error("PDF de OC: no se pudo agregar el pedido:", err instanceof Error ? err.message : err);
    return pdf;
  }
}

/** PDF de la OC de Defontana con el recuadro del pedido relacionado (si se conoce). */
export async function pdfDeOCConPedido(numero: number, folio: string): Promise<Buffer | null> {
  const datos = await pdfDeOC(numero);
  if (!datos) return null;
  return folio ? estamparPedido(datos, folio) : datos;
}
