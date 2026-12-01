import { agregarMensaje, db, normArea } from "@/lib/chat";
import { DESTINATARIO_ADQUISICIONES, emailDeArea } from "@/lib/correos";
import {
  enviarCorreo,
  getGoogleEmail,
  leerCorreoPedido,
  threadEnMiBuzon,
} from "@/lib/google-oauth";

const asuntoRe = (a: string) => (/^re:/i.test(a) ? a : `Re: ${a}`);

/**
 * Responde en la cadena de correo del pedido (la del correo de solicitud) con el
 * aviso. Sale desde la cuenta Google de quien ejecuta la acción en el panel;
 * sin Google conectado, o en un pedido sin cadena registrada (los anteriores a
 * que la app guardara el Message-ID), no sale nada y el aviso queda solo en el
 * chat. Para: quien envió el pedido y Adquisiciones; copia: el grupo del área.
 * Con AVISOS_CORREO=0 se apaga sin tocar el código.
 */
async function avisarPorCorreo(folio: string, area: string, texto: string): Promise<void> {
  if (process.env.AVISOS_CORREO === "0") return;
  const yo = await getGoogleEmail();
  if (!yo) return;
  const original = await leerCorreoPedido(folio);
  if (!original?.rfcMessageId) return;

  const sinYo = (l: string[]) => l.filter((a) => a !== yo);
  const para = sinYo([...new Set([original.remitente, DESTINATARIO_ADQUISICIONES])]);
  const emailArea = emailDeArea(area);
  const cc = sinYo(emailArea && !para.includes(emailArea) ? [emailArea] : []);
  if (para.length === 0) return;

  // El threadId es distinto en cada buzón: se busca por Message-ID. Si quien
  // avisa no tiene el correo original, igual sale con las cabeceras de respuesta.
  const threadId = await threadEnMiBuzon(yo, original.rfcMessageId).catch(() => null);
  await enviarCorreo(yo, {
    para,
    cc,
    asunto: asuntoRe(original.asunto),
    texto: [
      "Estimados,",
      "",
      `Pedido ${folio}: ${texto}`,
      "",
      "Este es un aviso automático del sistema de Centralización de Adquisiciones.",
      "",
      "Saludos,",
      "Adquisiciones",
    ].join("\n"),
    inReplyTo: original.rfcMessageId,
    threadId: threadId ?? undefined,
  });
}

/**
 * Avisos automáticos de Adquisiciones al solicitante. Van al chat del pedido
 * (queda como historial y el solicitante ve el contador de no leídos de su
 * área) y, además, como respuesta en la cadena de correo del pedido, para que
 * lleguen aunque no abra el chat.
 *
 * Nunca lanza: un aviso es secundario y no debe tumbar el cambio que lo causó.
 * El chat y el correo son independientes: si uno falla, el otro igual sale.
 * Con `dedupe` el mismo aviso no se repite mientras viva la clave (doble clic,
 * dos guardados seguidos).
 */
export async function avisarAlSolicitante(
  folio: string,
  area: string,
  texto: string,
  dedupe?: { clave: string; ttlSegundos: number }
): Promise<void> {
  if (!folio || !area) return;
  try {
    if (dedupe) {
      const nuevo = await db().set(`aviso:${dedupe.clave}`, "1", {
        nx: true,
        ex: dedupe.ttlSegundos,
      });
      if (!nuevo) return;
    }
  } catch {
    // Redis caído: se avisa igual (mejor un aviso repetido que ninguno).
  }
  await Promise.allSettled([
    agregarMensaje(folio, normArea(area), {
      id: crypto.randomUUID(),
      rol: "adquisiciones",
      autor: "Adquisiciones",
      texto: `🔔 Aviso automático: ${texto}`,
      ts: Date.now(),
      adjuntos: [],
    }),
    avisarPorCorreo(folio, area, texto).catch((err) =>
      console.error("Aviso por correo falló:", err instanceof Error ? err.message : err)
    ),
  ]);
}

/** «A», «A y B», «A, B y C», «A, B y 2 más». */
export function listarNombres(nombres: string[], max = 3): string {
  const lista = nombres.map((n) => `«${n}»`);
  if (lista.length <= 1) return lista.join("");
  if (lista.length <= max) return `${lista.slice(0, -1).join(", ")} y ${lista[lista.length - 1]}`;
  return `${lista.slice(0, max).join(", ")} y ${lista.length - max} más`;
}
