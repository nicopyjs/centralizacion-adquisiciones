import { NextResponse } from "next/server";
import { areaLabel, getSesion } from "@/lib/auth";
import { leerAdjuntos } from "@/lib/adjuntos";
import { db, normArea } from "@/lib/chat";
import { conLogoEnLinea, logoIncrustado } from "@/lib/correo-html";
import {
  DESTINATARIO_ADQUISICIONES,
  GERENCIA_EMAILS,
  emailDeArea,
} from "@/lib/correos";
import { articulosSheetId, readRange } from "@/lib/google-sheets";
import {
  GoogleAuthError,
  enviarCorreo,
  getGoogleEmail,
  kReportes,
  leerCorreoPedido,
  threadEnMiBuzon,
} from "@/lib/google-oauth";
import { armarReporte, etiquetaReporte, htmlReporte, textoReporte } from "@/lib/reporte-pedido";

/**
 * Reporte por correo del estado de un pedido: qué llegó a bodega y de qué OC
 * (con sus partes de entrada y facturas) y qué falta por llegar. Se arma en el
 * servidor con lo guardado en la planilla y lo que dice Defontana, y sale como
 * respuesta en la cadena del correo original del pedido, con copia al área y a
 * gerencia. Solo funciona para pedidos enviados desde la app (que guardan el
 * Message-ID del correo original); los antiguos no tienen cadena registrada.
 *
 *  - GET  ?folio=          → destinatarios, asunto y reportes previos.
 *  - GET  ?folio=&vista=1  → además, el HTML del reporte para verlo antes de enviar.
 *  - POST (multipart)      → envía el reporte: folio, comentario, archivo[].
 */

const FOLIO_RE = /^[A-Z]{3}-\d+$/;

type Reporte = { ts: number; por: string; oc: string; nota: string };

function error(msg: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: msg, ...extra }, { status });
}

/** Área del pedido (texto de la planilla) si la sesión puede verlo; si no, null. */
async function areaAccesible(folio: string): Promise<string | null | undefined> {
  const sesion = await getSesion();
  if (!sesion) return undefined;
  const filas = await readRange(articulosSheetId(), "Pedidos!A2:D");
  const fila = filas.find((f) => String(f[0] ?? "").trim() === folio);
  if (!fila) return null;
  const area = String(fila[3] ?? "").trim();
  if (sesion.perfil === "adquisiciones") return area;
  if (sesion.area && normArea(areaLabel(sesion.area)) === normArea(area)) return area;
  return undefined;
}

function destinatarios(remitente: string, area: string, yo: string | null) {
  const sinYo = (l: string[]) => l.filter((a) => a !== yo);
  const para = sinYo([...new Set([remitente, DESTINATARIO_ADQUISICIONES])]);
  const emailArea = emailDeArea(area);
  const cc = sinYo(
    [...new Set([...(emailArea ? [emailArea] : []), ...GERENCIA_EMAILS])].filter(
      (a) => !para.includes(a)
    )
  );
  return { para, cc };
}

const asuntoRe = (a: string) => (/^re:/i.test(a) ? a : `Re: ${a}`);

export async function GET(request: Request) {
  const url = new URL(request.url);
  const folio = url.searchParams.get("folio")?.trim() ?? "";
  if (!FOLIO_RE.test(folio)) return error("Folio inválido.", 400);
  const area = await areaAccesible(folio);
  if (area === undefined) return error("No autorizado.", 401);
  if (area === null) return error("El pedido no existe.", 404);

  const original = await leerCorreoPedido(folio);
  const reportes =
    (await db().lrange<Reporte>(kReportes(folio), 0, -1).catch(() => [])) ?? [];
  if (!original?.rfcMessageId) {
    return NextResponse.json({ tieneCadena: false, reportes });
  }
  let vista: string | undefined;
  if (url.searchParams.get("vista") === "1") {
    try {
      const rep = await armarReporte(folio);
      if (rep) vista = conLogoEnLinea(htmlReporte(rep, "", url.origin));
    } catch (err) {
      console.error("Vista previa del reporte falló:", err);
    }
  }
  const yo = await getGoogleEmail();
  return NextResponse.json({
    tieneCadena: true,
    asunto: asuntoRe(original.asunto),
    ...destinatarios(original.remitente, area, yo),
    reportes,
    ...(vista ? { vista } : {}),
  });
}

export async function POST(request: Request) {
  const email = await getGoogleEmail();
  if (!email) {
    return error("Conecta tu cuenta de Google para enviar el reporte.", 401, {
      reconectar: true,
    });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return error("Solicitud inválida.", 400);
  }
  const campo = (k: string, max: number) => {
    const v = form.get(k);
    return typeof v === "string" ? v.trim().slice(0, max) : "";
  };
  const folio = campo("folio", 20);
  const comentario = campo("comentario", 2000);
  if (!FOLIO_RE.test(folio)) return error("Folio inválido.", 400);

  const area = await areaAccesible(folio);
  if (area === undefined) return error("No autorizado.", 401);
  if (area === null) return error("El pedido no existe.", 404);

  const original = await leerCorreoPedido(folio);
  if (!original?.rfcMessageId) {
    return error(
      "Este pedido no tiene su cadena de correo registrada (solo los pedidos enviados desde la app).",
      409
    );
  }

  const leidos = await leerAdjuntos(form);
  if (!leidos.ok) return error(leidos.error, leidos.status);

  let reporte;
  try {
    reporte = await armarReporte(folio);
  } catch (err) {
    console.error("No se pudo armar el reporte:", err);
    return error("No se pudo armar el reporte del pedido.", 502);
  }
  if (!reporte) return error("El pedido no tiene artículos vigentes que reportar.", 400);

  const { para, cc } = destinatarios(original.remitente, area, email);
  try {
    // El threadId es distinto en cada buzón: se busca por Message-ID. Si quien
    // reporta no tiene el correo original, el reporte igual sale con las
    // cabeceras de respuesta y los demás lo ven dentro de la cadena.
    const threadId = await threadEnMiBuzon(email, original.rfcMessageId).catch(
      () => null
    );
    await enviarCorreo(email, {
      para,
      cc,
      asunto: asuntoRe(original.asunto),
      texto: textoReporte(reporte, comentario),
      html: htmlReporte(reporte, comentario, new URL(request.url).origin),
      imagenes: [logoIncrustado()],
      adjuntos: leidos.adjuntos,
      inReplyTo: original.rfcMessageId,
      threadId: threadId ?? undefined,
    });
    const etiqueta = etiquetaReporte(reporte);
    const registro: Reporte = { ts: Date.now(), por: email, ...etiqueta };
    await db().rpush(kReportes(folio), registro);
    return NextResponse.json({ ok: true, reporte: registro, enCadena: threadId !== null });
  } catch (err) {
    if (err instanceof GoogleAuthError) {
      return error(err.message, 401, { reconectar: true });
    }
    console.error("Reporte por correo falló:", err);
    return error("No se pudo enviar el reporte.", 502);
  }
}
