import { NextResponse } from "next/server";
import { areasAprobador } from "@/lib/aprobadores-oc";
import { detalleOC } from "@/lib/defontana";
import { getGoogleEmail } from "@/lib/google-oauth";
import { leerHistorial, ocsConConsultas } from "@/lib/oc-consultas";
import { areaDeCentro } from "@/lib/oc-aprobacion";

export const dynamic = "force-dynamic";

/**
 * Historial de OC anuladas de las áreas de la cuenta: quién, cuándo y por qué.
 * Salen las que se anularon desde esta pantalla (con motivo) y las que, teniendo
 * historial de consultas, figuran «Anulado» en Defontana (sin motivo registrado).
 */
export async function GET() {
  const email = await getGoogleEmail();
  const areas = await areasAprobador(email);
  if (areas.length === 0) return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  try {
    const ocs = (
      await Promise.all(
        (await ocsConConsultas()).map(async (numero) => {
          const [eventos, d] = await Promise.all([leerHistorial(numero), detalleOC(numero).catch(() => null)]);
          const anulacion = eventos.findLast((e) => e.tipo === "anulada");
          if (!d || (!anulacion && d.estado !== "Anulado")) return null;
          if (!areas.includes(areaDeCentro(d.centro))) return null;
          return {
            numero,
            proveedor: d.proveedor,
            centro: d.centro,
            total: d.total,
            por: anulacion?.por ?? "",
            ts: anulacion?.ts ?? 0,
            motivo: anulacion?.texto ?? "",
          };
        })
      )
    ).filter((o) => o !== null);
    return NextResponse.json({ ocs: ocs.sort((a, b) => b.ts - a.ts || b.numero - a.numero) });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Error desconocido" }, { status: 502 });
  }
}
