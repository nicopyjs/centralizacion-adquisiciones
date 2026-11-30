import { agregarMensaje, db, normArea } from "@/lib/chat";

/**
 * Avisos automáticos de Adquisiciones al solicitante. Van al chat del pedido
 * (nada sale por correo): el hilo queda como historial y el solicitante ve el
 * contador de no leídos de su área.
 *
 * Idea pendiente: mandar también estos avisos a la cadena de correo del pedido
 * (el hilo de «Reportar por correo»), para que lleguen aunque el solicitante no
 * abra el chat. Hoy solo van al chat; el punto de enganche es esta función.
 *
 * Nunca lanza: un aviso es secundario y no debe tumbar el cambio que lo causó.
 * Con `dedupe` el mismo aviso no se repite mientras viva la clave (doble clic,
 * dos guardados seguidos).
 */
export async function avisarAlSolicitante(
  folio: string,
  area: string,
  texto: string,
  dedupe?: { clave: string; ttlSegundos: number }
): Promise<void> {
  try {
    if (!folio || !area) return;
    if (dedupe) {
      const nuevo = await db().set(`aviso:${dedupe.clave}`, "1", {
        nx: true,
        ex: dedupe.ttlSegundos,
      });
      if (!nuevo) return;
    }
    await agregarMensaje(folio, normArea(area), {
      id: crypto.randomUUID(),
      rol: "adquisiciones",
      autor: "Adquisiciones",
      texto: `🔔 Aviso automático: ${texto}`,
      ts: Date.now(),
      adjuntos: [],
    });
  } catch {
    // Redis caído o sin configurar: el cambio en la planilla igual vale.
  }
}

/** «A», «A y B», «A, B y C», «A, B y 2 más». */
export function listarNombres(nombres: string[], max = 3): string {
  const lista = nombres.map((n) => `«${n}»`);
  if (lista.length <= 1) return lista.join("");
  if (lista.length <= max) return `${lista.slice(0, -1).join(", ")} y ${lista[lista.length - 1]}`;
  return `${lista.slice(0, max).join(", ")} y ${lista.length - max} más`;
}
