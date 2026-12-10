import { NextResponse } from "next/server";
import { areasAprobador } from "@/lib/aprobadores-oc";
import { correoHtml, logoIncrustado } from "@/lib/correo-html";
import { DESTINATARIO_ADQUISICIONES } from "@/lib/correos";
import { detalleOC } from "@/lib/defontana";
import { GoogleAuthError, enviarCorreo, getGoogleEmail } from "@/lib/google-oauth";
import { ocsPorAprobar } from "@/lib/oc-aprobacion";
import { aclararConsulta, marcarConsulta } from "@/lib/oc-consultas";
import { pdfDeOCConPedido } from "@/lib/oc-pdf-sello";

export const dynamic = "force-dynamic";

const clp = (n: number) => `$${Math.round(n).toLocaleString("es-CL")}`;
const error = (msg: string, status: number) => NextResponse.json({ error: msg }, { status });

/** La OC, solo si está pendiente y es de un área de quien consulta. */
async function acceso(numero: number) {
  const email = await getGoogleEmail();
  const areas = await areasAprobador(email);
  if (!email || areas.length === 0) return { fallo: error("No autorizado.", 401) };
  const oc = (await ocsPorAprobar(areas)).find((o) => o.numero === numero);
  if (!oc) return { fallo: error("OC no encontrada entre tus pendientes.", 404) };
  return { email, oc };
}

/**
 * Envía a Adquisiciones una consulta sobre artículos de una OC (desde la cuenta
 * Google de quien pregunta) y deja esas líneas marcadas.
 * Body: { numero, lineas: number[], mensaje }.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const numero = Number(body?.numero);
  const pedidas: number[] = Array.isArray(body?.lineas) ? body.lineas.map(Number) : [];
  const mensaje = String(body?.mensaje ?? "").trim();
  if (!Number.isInteger(numero) || numero <= 0 || pedidas.length === 0) {
    return error("Marca al menos un artículo.", 400);
  }
  if (!mensaje || mensaje.length > 2000) {
    return error("Escribe tu consulta (máximo 2000 caracteres).", 400);
  }
  try {
    const a = await acceso(numero);
    if ("fallo" in a) return a.fallo;
    const { email, oc } = a;
    const d = await detalleOC(numero);
    if (!d) return error("La OC no existe en Defontana.", 404);
    const elegidas = d.lineas.filter((l) => pedidas.includes(l.linea));
    if (elegidas.length === 0) return error("Los artículos ya no están en la OC. Actualiza.", 409);

    const datos = [
      oc.folio ? `Pedido: ${oc.folio}` : "",
      `OC: ${numero}`,
      `Proveedor: ${d.proveedor || oc.proveedor}`,
      `Área: ${oc.area}`,
      `Centro de negocio: ${d.centro || oc.centro}`,
      `Fecha de emisión: ${d.fecha || oc.fecha}`,
      `Total OC: ${clp(d.total)}`,
    ].filter(Boolean);
    const items = elegidas.map((l) => ({
      cantidad: `${l.pedida.toLocaleString("es-CL")} × ${clp(l.precio)} = ${clp(l.pedida * l.precio)}`,
      nombre: `${l.codigo} · ${l.descripcion}`,
    }));
    const pdf = await pdfDeOCConPedido(numero, oc.folio).catch(() => null);
    const url = oc.folio
      ? `${new URL(request.url).origin}/gestion-pedidos?pedido=${encodeURIComponent(oc.folio)}`
      : "";

    await enviarCorreo(email, {
      para: [DESTINATARIO_ADQUISICIONES],
      cc: [],
      asunto: `Consulta OC ${numero}${oc.folio ? ` · Pedido ${oc.folio}` : ""}`,
      texto: [
        "Estimados,",
        "",
        "Tengo una consulta antes de aprobar esta orden de compra:",
        "",
        mensaje,
        "",
        "Artículos consultados:",
        ...items.map((i) => `- ${i.nombre} (${i.cantidad})`),
        "",
        ...datos,
        "",
        "Saludos.",
      ].join("\n"),
      html: correoHtml({
        etiqueta: oc.folio ? `Pedido ${oc.folio}` : `OC ${numero}`,
        titulo: `Consulta sobre la OC ${numero}`,
        parrafos: [`Consulta: ${mensaje}`, ...datos],
        listas: [{ titulo: "Artículos consultados", tono: "pendiente", items }],
        ...(url ? { boton: { texto: "Ver pedido", url } } : {}),
      }),
      imagenes: [logoIncrustado()],
      adjuntos: pdf ? [{ nombre: `OC ${numero}.pdf`, mime: "application/pdf", datos: pdf }] : [],
    });
    // Se marca solo si el correo salió.
    await marcarConsulta(numero, elegidas.map((l) => l.linea), {
      por: email,
      ts: Date.now(),
      mensaje,
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof GoogleAuthError) return error(err.message, 401);
    return error(err instanceof Error ? err.message : "No se pudo enviar la consulta.", 502);
  }
}

/** Da por aclarada la consulta de una línea. Body: { numero, linea }. */
export async function DELETE(request: Request) {
  const body = await request.json().catch(() => null);
  const numero = Number(body?.numero);
  const linea = Number(body?.linea);
  if (!Number.isInteger(numero) || !Number.isInteger(linea)) return error("Datos inválidos.", 400);
  try {
    const a = await acceso(numero);
    if ("fallo" in a) return a.fallo;
    await aclararConsulta(numero, linea);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return error(err instanceof Error ? err.message : "No se pudo quitar la marca.", 502);
  }
}
