import { NextResponse } from "next/server";
import { haySesion } from "@/lib/auth";
import { detalleFacturasOC } from "@/lib/defontana";

// Buscar el comprobante de pago recorre comprobantes contables: puede tardar.
export const maxDuration = 60;

/**
 * Detalle de las facturas de una OC y de cómo se pagaron (tipo y número de documento,
 * vencimientos, cuotas). Solo lectura.
 *
 * GET ?oc=4821  →  { facturas: DetalleFacturaOC[] }
 */
export async function GET(request: Request) {
  if (!(await haySesion())) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  const oc = Number(new URL(request.url).searchParams.get("oc"));
  if (!Number.isInteger(oc) || oc <= 0 || oc > 99_999_999) {
    return NextResponse.json({ error: "N° de OC inválido." }, { status: 400 });
  }
  try {
    return NextResponse.json({ facturas: await detalleFacturasOC(oc) });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
