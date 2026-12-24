import { NextResponse } from "next/server";
import { areasAprobador, puedeAprobar } from "@/lib/aprobadores-oc";
import { avisarAlSolicitante } from "@/lib/avisos";
import { anularOC, detalleOC } from "@/lib/defontana";
import { getGoogleEmail } from "@/lib/google-oauth";
import { registrarEvento } from "@/lib/oc-consultas";
import { descartarOCPendiente, listarOCPendientes, ocsPorAprobar } from "@/lib/oc-aprobacion";

export const dynamic = "force-dynamic";

/**
 * Anula una OC que espera aprobación (PurchaseOrder/UpdateState, Status 6).
 * Solo cuentas que pueden aprobar, y solo OC «Ingresado» de sus áreas. Body: { numero, motivo } (el motivo es obligatorio y queda en el historial de la OC).
 */
export async function POST(request: Request) {
  const email = await getGoogleEmail();
  const areas = await areasAprobador(email);
  if (areas.length === 0) return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  if (!(await puedeAprobar(email))) {
    return NextResponse.json({ error: "Tu cuenta puede ver las OC, pero no anularlas." }, { status: 403 });
  }
  let numero = 0;
  let motivo = "";
  try {
    const body = await request.json();
    numero = Number(body?.numero);
    motivo = typeof body?.motivo === "string" ? body.motivo.trim().slice(0, 2000) : "";
  } catch {
    // numero queda en 0
  }
  if (!motivo) {
    return NextResponse.json({ error: "Indica el motivo de la anulación." }, { status: 400 });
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
    // Queda en el historial de la OC (sin vencimiento), junto a las consultas.
    await registrarEvento(numero, {
      tipo: "anulada",
      lineas: [],
      por: email ?? "",
      ts: Date.now(),
      texto: motivo,
    }).catch((err) => console.error("No se pudo guardar el motivo de anulación:", err));
    await descartarOCPendiente(numero).catch(() => {});
    // Aviso solo en el chat del pedido (el correo queda para aprobaciones).
    const folio = p?.folio || oc.folio;
    const area = p?.area || oc.areaPedido || oc.area;
    if (folio && area) {
      await avisarAlSolicitante(
        folio,
        area,
        `se anuló la OC ${numero}${oc.proveedor ? ` (${oc.proveedor})` : ""} de tu pedido. Motivo: ${motivo}`,
        { clave: `oc-anulada:${numero}`, ttlSegundos: 7 * 24 * 3600 }
      ).catch(() => {});
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
