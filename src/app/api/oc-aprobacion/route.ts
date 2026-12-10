import { NextResponse } from "next/server";
import { areasAprobador } from "@/lib/aprobadores-oc";
import { aprobarOC, detalleOC } from "@/lib/defontana";
import { getGoogleEmail } from "@/lib/google-oauth";
import { cerrarOCAprobada, listarOCPendientes } from "@/lib/oc-aprobacion";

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

/**
 * Aprueba una OC pendiente (ApproveCommercial en Defontana). Body: { numero }.
 * Solo OC «Ingresado» de las áreas del aprobador, creadas desde la app.
 */
export async function POST(request: Request) {
  const email = await getGoogleEmail();
  const areas = await areasAprobador(email);
  if (areas.length === 0) return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  let numero = 0;
  try {
    numero = Number((await request.json())?.numero);
  } catch {
    // numero queda en 0
  }
  if (!Number.isInteger(numero) || numero <= 0) {
    return NextResponse.json({ error: "N° de OC inválido." }, { status: 400 });
  }
  try {
    const p = (await listarOCPendientes()).find((x) => x.numero === numero);
    if (!p || !areas.includes(p.area.trim().toLowerCase())) {
      return NextResponse.json({ error: "OC no encontrada entre tus pendientes." }, { status: 404 });
    }
    const d = await detalleOC(numero);
    if (!d) return NextResponse.json({ error: "La OC no existe en Defontana." }, { status: 404 });
    // Si ya estaba aprobada (p. ej. desde Defontana), solo se cierra el aviso.
    if (d.estado === "Ingresado") await aprobarOC(numero);
    else if (d.estado === "Anulado") {
      return NextResponse.json({ error: "La OC está anulada." }, { status: 409 });
    }
    console.log(`OC ${numero} aprobada por ${email}`);
    await cerrarOCAprobada(p).catch((err) =>
      console.error("Aviso de aprobación falló:", err instanceof Error ? err.message : err)
    );
    return NextResponse.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
