import { NextResponse } from "next/server";
import { haySesion } from "@/lib/auth";
import { getCentrosNegocio } from "@/lib/centros";
import { detalleDocumentoInventario } from "@/lib/defontana";

/**
 * Detalle (solo lectura) de un documento de inventario hecho desde la app, p. ej. un
 * consumo interno. GET ?tipo=CI&folio=2348[&anio=2026]
 */
export const maxDuration = 60;

export async function GET(request: Request) {
  if (!(await haySesion())) return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  const q = new URL(request.url).searchParams;
  const tipo = (q.get("tipo") ?? "").trim();
  const folio = Number(q.get("folio"));
  const anio = q.get("anio") ? Number(q.get("anio")) : undefined;
  if (!/^[A-Z_]{1,10}$/.test(tipo) || !Number.isInteger(folio) || folio <= 0 || (anio !== undefined && !Number.isInteger(anio))) {
    return NextResponse.json({ error: "Datos del documento inválidos." }, { status: 400 });
  }
  try {
    const doc = await detalleDocumentoInventario(tipo, folio, anio);
    if (!doc) return NextResponse.json({ error: "Defontana no encontró ese documento." }, { status: 404 });
    if (doc.centro) {
      const nombre = (await getCentrosNegocio().catch(() => [])).find((c) => c.codigo === doc.centro)?.descripcion;
      if (nombre) doc.centro = `${nombre} · ${doc.centro}`;
    }
    return NextResponse.json({ documento: doc });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Error desconocido" }, { status: 502 });
  }
}
