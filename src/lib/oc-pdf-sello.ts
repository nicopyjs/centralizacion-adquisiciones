import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { pdfDeOC } from "@/lib/defontana";

/**
 * Agrega al PDF de la OC (el de Defontana) la fila «PEDIDO  INT-100» en el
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
    // Se escribe como una fila más de la tabla, en la línea de «MONEDA»: mismas
    // columnas (x = 310 y 393), línea base (273.85 desde arriba), tamaño y color
    // que «FORMA PAGO CONTADO»; medidas tomadas del propio PDF de Defontana.
    const negrita = await doc.embedFont(StandardFonts.HelveticaBold);
    const normal = await doc.embedFont(StandardFonts.Helvetica);
    const y = height - 273.85;
    const comun = { y, size: 8, color: rgb(0, 0, 0) };
    pagina.drawText("PEDIDO", { ...comun, x: 310, font: negrita });
    pagina.drawText(folio.toUpperCase(), { ...comun, x: 393, font: normal });
    return Buffer.from(await doc.save());
  } catch (err) {
    console.error("PDF de OC: no se pudo agregar el pedido:", err instanceof Error ? err.message : err);
    return pdf;
  }
}

/** PDF de la OC de Defontana con el pedido relacionado (si se conoce). */
export async function pdfDeOCConPedido(numero: number, folio: string): Promise<Buffer | null> {
  const datos = await pdfDeOC(numero);
  if (!datos) return null;
  return folio ? estamparPedido(datos, folio) : datos;
}
