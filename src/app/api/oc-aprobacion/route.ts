import { NextResponse } from "next/server";
import { areasAprobador } from "@/lib/aprobadores-oc";
import { detalleOC } from "@/lib/defontana";
import { getGoogleEmail } from "@/lib/google-oauth";
import { listarOCPendientes } from "@/lib/oc-aprobacion";

export const dynamic = "force-dynamic";

/** OC «Ingresado» (creadas desde la app) de las áreas del aprobador. */
export async function GET() {
  const areas = await areasAprobador(await getGoogleEmail());
  if (areas.length === 0) return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  try {
    const pendientes = (await listarOCPendientes()).filter((p) =>
      areas.includes(p.area.trim().toLowerCase())
    );
    const ocs = (
      await Promise.all(
        pendientes.map(async (p) => {
          const d = await detalleOC(p.numero).catch(() => null);
          // Ya aprobada o anulada: sale de la lista (el cron la limpia y avisa).
          if (!d || d.estado !== "Ingresado") return null;
          return {
            numero: p.numero,
            folio: p.folio,
            area: p.area,
            creadaPor: p.enviadoPor,
            ts: p.ts,
            proveedor: d.proveedor || p.proveedor || "",
            centro: d.centro,
            fecha: d.fecha,
            neto: d.neto,
            iva: d.iva,
            total: d.total,
            lineas: d.lineas.map((l) => ({
              codigo: l.codigo,
              descripcion: l.descripcion,
              cantidad: l.pedida,
              precio: l.precio,
            })),
          };
        })
      )
    ).filter((o) => o !== null);
    return NextResponse.json({ ocs });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
