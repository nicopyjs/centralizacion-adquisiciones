import { NextResponse } from "next/server";
import { areasAprobador, puedeAprobar } from "@/lib/aprobadores-oc";
import { avisarAlSolicitante } from "@/lib/avisos";
import { anularOC, detalleOC } from "@/lib/defontana";
import { getGoogleEmail } from "@/lib/google-oauth";
import { descartarOCPendiente, listarOCPendientes, ocsPorAprobar } from "@/lib/oc-aprobacion";

export const dynamic = "force-dynamic";

/**
 * Anula una OC que espera aprobación (PurchaseOrder/UpdateState, Status 6).
 * Solo cuentas que pueden aprobar, y solo OC «Ingresado» de sus áreas. Body: { numero }.
 */
export async function POST(request: Request) {
  const email = await getGoogleEmail();
  const areas = await areasAprobador(email);
  if (areas.length === 0) return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  if (!(await puedeAprobar(email))) {
    return NextResponse.json({ error: "Tu cuenta puede ver las OC, pero no anularlas." }, { status: 403 });
  }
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
    const oc = (await ocsPorAprobar(areas)).find((x) => x.numero === numero);
    if (!oc) {
      return NextResponse.json({ error: "OC no encontrada entre tus pendientes." }, { status: 404 });
    }
    const d = await detalleOC(numero);
    if (!d) return NextResponse.json({ error: "La OC no existe en Defontana." }, { status: 404 });
    if (d.estado !== "Ingresado") {
      return NextResponse.json(
        { error: `La OC ya no está pendiente (estado «${d.estado}»). Actualiza la lista.` },
        { status: 409 }
      );
    }
    const p = (await listarOCPendientes()).find((x) => x.numero === numero);
    await anularOC(numero);
    console.log(`OC ${numero} anulada por ${email}`);
    await descartarOCPendiente(numero).catch(() => {});
    // Aviso solo en el chat del pedido (el correo queda para aprobaciones).
    const folio = p?.folio || oc.folio;
    const area = p?.area || oc.areaPedido || oc.area;
    if (folio && area) {
      await avisarAlSolicitante(
        folio,
        area,
        `se anuló la OC ${numero}${oc.proveedor ? ` (${oc.proveedor})` : ""} de tu pedido.`,
        { clave: `oc-anulada:${numero}`, ttlSegundos: 7 * 24 * 3600 }
      ).catch(() => {});
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
