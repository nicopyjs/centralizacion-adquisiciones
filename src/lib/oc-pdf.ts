import { carpetaDePedido, descargarArchivo, listarArchivosPedido, subirArchivo } from "@/lib/drive";
import { pdfDeOCConPedido } from "@/lib/oc-pdf-sello";

/** Nombre del PDF de una OC dentro de la carpeta Drive del pedido. */
export const nombrePdfOC = (numero: number) => `OC ${numero}.pdf`;

/**
 * PDF de la OC en la carpeta Drive del pedido. Si ya está guardado se entrega ese
 * archivo (no se pide de nuevo a Defontana); si no, se pide a Defontana y se guarda.
 * Si Drive falla, igual se entrega el PDF de Defontana. null si Defontana no lo da.
 */
export async function pdfDeOCDelPedido(
  folio: string,
  numero: number
): Promise<{ datos: Buffer; desdeDrive: boolean } | null> {
  const nombre = nombrePdfOC(numero);
  try {
    const guardado = (await listarArchivosPedido(folio)).find((a) => a.nombre === nombre);
    if (guardado) {
      const r = await descargarArchivo(guardado.id);
      return { datos: Buffer.from(await r.arrayBuffer()), desdeDrive: true };
    }
  } catch (err) {
    console.error("PDF de OC: no se pudo leer de Drive:", err instanceof Error ? err.message : err);
  }
  const datos = await pdfDeOCConPedido(numero, folio);
  if (!datos) return null;
  try {
    await subirArchivo(await carpetaDePedido(folio), nombre, "application/pdf", datos);
  } catch (err) {
    console.error("PDF de OC: no se pudo guardar en Drive:", err instanceof Error ? err.message : err);
  }
  return { datos, desdeDrive: false };
}
