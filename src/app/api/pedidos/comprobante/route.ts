import { NextResponse } from "next/server";
import { haySesion } from "@/lib/auth";
import { getCentrosNegocio } from "@/lib/centros";
import { comprobanteContable, comprobanteDeFactura } from "@/lib/defontana";

/**
 * Comprobante contable (solo lectura) de un movimiento de una OC, para verlo
 * desde el detalle de la OC en Gestión de Pedidos.
 *
 * GET ?tipo=INV_PE_CD&numero=292&anio=2026           (parte de entrada: ya se conoce el comprobante)
 * GET ?rut=99.574.860-6&documento=1947122&fecha=2026-11-27   (factura: se busca su comprobante)
 */
export const maxDuration = 60;

export async function GET(request: Request) {
  if (!(await haySesion())) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  const q = new URL(request.url).searchParams;
  try {
    let tipo = (q.get("tipo") ?? "").trim();
    let numero = Number(q.get("numero"));
    let anio = Number(q.get("anio"));

    if (!tipo) {
      const rut = (q.get("rut") ?? "").trim();
      const documento = (q.get("documento") ?? "").trim();
      const fecha = (q.get("fecha") ?? "").trim();
      if (!rut || !documento || !fecha) {
        return NextResponse.json({ error: "Faltan datos del comprobante." }, { status: 400 });
      }
      const c = await comprobanteDeFactura(rut, documento, fecha, (q.get("tipodoc") ?? "").trim());
      if (!c) {
        return NextResponse.json(
          { error: "No encontré el comprobante contable de esa factura." },
          { status: 404 }
        );
      }
      ({ tipo, numero, anio } = c);
    }

    if (!/^[\p{L}\p{N}_ .-]{1,40}$/u.test(tipo) || !Number.isInteger(numero) || numero <= 0 || !Number.isInteger(anio) || anio < 2000 || anio > 2100) {
      return NextResponse.json({ error: "Datos del comprobante inválidos." }, { status: 400 });
    }
    const comprobante = await comprobanteContable(tipo, numero, anio);
    if (!comprobante) {
      return NextResponse.json({ error: "Defontana no encontró ese comprobante." }, { status: 404 });
    }
    if (comprobante.centro) {
      const nombre = (await getCentrosNegocio().catch(() => [])).find((c) => c.codigo === comprobante.centro)?.descripcion;
      if (nombre) comprobante.centro = `${nombre} · ${comprobante.centro}`;
    }
    return NextResponse.json({ comprobante });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
