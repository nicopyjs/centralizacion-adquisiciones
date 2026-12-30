import { agregarMensaje, db, normArea } from "@/lib/chat";
import { type PlantillaCorreo, correoHtml, logoIncrustado } from "@/lib/correo-html";
import { DESTINATARIO_ADQUISICIONES, GERENCIA_EMAILS, supervisorOC } from "@/lib/correos";
import { armarReporte, htmlReporte, textoReporte } from "@/lib/reporte-pedido";
import { pdfDeOCConPedido } from "@/lib/oc-pdf-sello";
import {
  type AdjuntoSaliente,
  enviarCorreo,
  getGoogleEmail,
  leerCorreoPedido,
  threadEnMiBuzon,
} from "@/lib/google-oauth";

const asuntoRe = (a: string) => (/^re:/i.test(a) ? a : `Re: ${a}`);

const ORIGEN_APP = process.env.VERCEL_PROJECT_PRODUCTION_URL
  ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  : "https://centralizacion-adquisiciones.vercel.app";

/** Lo que el correo muestra además del texto del aviso. */
export type DetalleAviso = {
  /** Título grande del correo (p. ej. «Llegó parte de tu pedido»). */
  titulo: string;
  /** Frase corta de arriba del correo; por defecto, el texto del aviso. */
  introCorreo?: string;
  /**
   * Adjunta el reporte completo del pedido (qué llegó de cada OC con sus partes de
   * entrada y facturas, y qué falta y dónde se espera), para que el correo no deje
   * preguntas. Si no se puede armar, sale el aviso simple.
   */
  conReporte?: boolean;
  /** N° de OC cuyo PDF imprimible (el de Defontana) se adjunta al correo; si no se obtiene, sale sin él. */
  pdfOC?: number;
  listas?: PlantillaCorreo["listas"];
  /**
   * El correo en la cadena del pedido solo sale si esto es true: para no llenar la
   * cadena, solo cinco hitos lo piden (el pedido mismo, OC creada, OC aprobada,
   * llegada a bodega para retiro y PE_CD). El resto de los avisos queda únicamente en el chat.
   */
  correo?: boolean;
  /** Además de quien hizo el pedido, va a Adquisiciones (p. ej. al aprobarse la OC). */
  conAdquisiciones?: boolean;
  /** Gerencia va con copia (p. ej. al aprobarse una OC: quieren ver qué se está comprando). */
  conGerencia?: boolean;
  /** Otros destinatarios (p. ej. quien creó la OC, que no recibe lo que él mismo envía). */
  ademas?: string[];
  /** Cuenta desde la que sale el correo; por defecto, la de la sesión (para procesos sin sesión, como el cron). */
  enviarDesde?: string;
};

export type LineaRecepcion = { nombre: string; unidad: string; pedida: number; recibida: number };

const cantidad = (n: number, unidad: string) =>
  `${n.toLocaleString("es-CL")}${unidad ? ` ${unidad}` : ""}`;

/**
 * Estado de la recepción de un pedido: qué ya llegó a bodega y qué falta.
 * Devuelve el texto del aviso (chat) y las listas del correo.
 */
export function resumenRecepcion(lineas: LineaRecepcion[]): {
  texto: string;
  listas: NonNullable<DetalleAviso["listas"]>;
  completo: boolean;
} {
  const llegaron = lineas.filter((l) => l.recibida > 0);
  const faltan = lineas.filter((l) => l.pedida > 0 && l.recibida < l.pedida);
  const listas: NonNullable<DetalleAviso["listas"]> = [
    {
      titulo: "Llegó a bodega",
      tono: "ok",
      items: llegaron.map((l) => ({
        cantidad: `${cantidad(l.recibida, l.unidad)} de ${l.pedida.toLocaleString("es-CL")}`,
        nombre: l.nombre,
      })),
    },
    {
      titulo: "Pendiente por recibir",
      tono: "pendiente",
      items: faltan.map((l) => ({
        cantidad: `Faltan ${cantidad(l.pedida - l.recibida, l.unidad)}`,
        nombre: l.nombre,
      })),
    },
  ];
  const texto =
    faltan.length === 0
      ? "¡tu pedido llegó completo! Ya está en bodega de Adquisiciones."
      : `llegó parte de tu pedido. Ya en bodega: ${listarNombres(llegaron.map((l) => l.nombre), 4)}. ` +
        `Pendiente por recibir: ${faltan
          .slice(0, 4)
          .map((l) => `«${l.nombre}» (faltan ${cantidad(l.pedida - l.recibida, l.unidad)})`)
          .join(", ")}${faltan.length > 4 ? ` y ${faltan.length - 4} más` : ""}.`;
  return { texto, listas, completo: faltan.length === 0 };
}

/**
 * Responde en la cadena de correo del pedido (la del correo de solicitud) con el
 * aviso. Sale desde la cuenta Google de quien ejecuta la acción en el panel;
 * sin Google conectado, o en un pedido sin cadena registrada (los anteriores a
 * que la app guardara el Message-ID), no sale nada y el aviso queda solo en el
 * chat. Para: quien envió el pedido (y Adquisiciones si `conAdquisiciones`); sin copias.
 * Con AVISOS_CORREO=0 se apaga sin tocar el código.
 */
async function avisarPorCorreo(
  folio: string,
  texto: string,
  detalle?: DetalleAviso
): Promise<void> {
  if (process.env.AVISOS_CORREO === "0" || !detalle?.correo) return;
  const yo = detalle.enviarDesde ?? (await getGoogleEmail());
  if (!yo) return;
  const original = await leerCorreoPedido(folio);
  if (!original?.rfcMessageId) return;

  const sinYo = (l: string[]) => l.filter((a) => a !== yo);
  // Solo a quien hizo el pedido (y Adquisiciones si se pide): nunca al grupo del área.
  const para = sinYo([
    ...new Set([
      original.remitente,
      ...(detalle.ademas ?? []),
      ...(detalle.conAdquisiciones ? [DESTINATARIO_ADQUISICIONES] : []),
    ]),
  ]);
  if (para.length === 0) return;

  // El threadId es distinto en cada buzón: se busca por Message-ID. Si quien
  // avisa no tiene el correo original, igual sale con las cabeceras de respuesta.
  const threadId = await threadEnMiBuzon(yo, original.rfcMessageId).catch(() => null);
  const titulo = detalle?.titulo ?? "Novedad de tu pedido";
  const intro = detalle?.introCorreo ?? `${texto[0].toUpperCase()}${texto.slice(1)}`;
  const reporte = detalle?.conReporte ? await armarReporte(folio).catch(() => null) : null;

  let html: string;
  let cuerpoTexto: string;
  if (reporte) {
    html = htmlReporte(reporte, intro, ORIGEN_APP, { titulo, etiqueta: `Pedido ${folio}` });
    cuerpoTexto = `${textoReporte(reporte, intro)}\n\nEste es un aviso automático del sistema de Centralización de Adquisiciones.`;
  } else {
    const lineasTexto = (detalle?.listas ?? [])
      .filter((l) => l.items.length > 0)
      .flatMap((l) => ["", `${l.titulo}:`, ...l.items.map((i) => `- ${i.cantidad} · ${i.nombre}`)]);
    html = correoHtml({
      etiqueta: `Pedido ${folio}`,
      titulo,
      parrafos: [intro],
      listas: detalle?.listas,
      boton: {
        texto: "Ver pedido",
        url: `${ORIGEN_APP}/gestion-pedidos?pedido=${encodeURIComponent(folio)}`,
      },
    });
    cuerpoTexto = [
      "Estimados,",
      "",
      `Pedido ${folio}: ${texto}`,
      ...lineasTexto,
      "",
      "Este es un aviso automático del sistema de Centralización de Adquisiciones.",
      "",
      "Saludos,",
      "Adquisiciones",
    ].join("\n");
  }
  const adjuntos: AdjuntoSaliente[] = [];
  if (detalle?.pdfOC) {
    const datos = await pdfDeOCConPedido(detalle.pdfOC, folio).catch(() => null);
    if (datos) adjuntos.push({ nombre: `OC ${detalle.pdfOC}.pdf`, mime: "application/pdf", datos });
  }
  const cc = detalle?.conGerencia
    ? [...new Set(GERENCIA_EMAILS)].filter((a) => a !== yo && !para.includes(a))
    : [];
  await enviarCorreo(yo, {
    para,
    cc,
    asunto: asuntoRe(original.asunto),
    texto: cuerpoTexto,
    html,
    imagenes: [logoIncrustado()],
    adjuntos,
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
  dedupe?: { clave: string; ttlSegundos: number },
  detalle?: DetalleAviso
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
    avisarPorCorreo(folio, texto, detalle).catch((err) =>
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

/**
 * Correo aparte (fuera de la cadena del pedido) al supervisor que aprueba las OC
 * del área: la OC quedó «Ingresado» y hay que aprobarla en Defontana. Gerencia va
 * con copia. Lleva el PDF de la OC. Nunca lanza.
 */
export async function avisarSupervisorOC(p: {
  numero: number;
  folio: string;
  area: string;
  proveedor?: string;
  enviarDesde: string;
}): Promise<void> {
  if (process.env.AVISOS_CORREO === "0") return;
  try {
    const para = supervisorOC(p.area);
    if (!para) return;
    const adjuntos: AdjuntoSaliente[] = [];
    const datos = await pdfDeOCConPedido(p.numero, p.folio).catch(() => null);
    if (datos) adjuntos.push({ nombre: `OC ${p.numero}.pdf`, mime: "application/pdf", datos });
    const intro = `Se creó la OC ${p.numero}${p.proveedor ? ` a ${p.proveedor}` : ""} del pedido ${p.folio} y está en estado «Ingresado»: falta tu aprobación en Defontana.`;
    await enviarCorreo(p.enviarDesde, {
      para: [para],
      cc: [...new Set(GERENCIA_EMAILS)].filter((a) => a !== p.enviarDesde && a !== para),
      asunto: `Aprobar OC ${p.numero} · Pedido ${p.folio}`,
      texto: [
        "Estimado,",
        "",
        intro,
        adjuntos.length > 0 ? "Adjuntamos el PDF de la OC." : "",
        "",
        "Este es un aviso automático del sistema de Centralización de Adquisiciones.",
        "",
        "Saludos,",
        "Adquisiciones",
      ].join("\n"),
      html: correoHtml({
        etiqueta: `Pedido ${p.folio}`,
        titulo: `Falta aprobar la OC ${p.numero}`,
        parrafos: [intro, adjuntos.length > 0 ? "Adjuntamos el PDF de la OC." : ""].filter(Boolean),
        boton: { texto: "Revisar y aprobar", url: `${ORIGEN_APP}/aprobacion-oc` },
      }),
      imagenes: [logoIncrustado()],
      adjuntos,
    });
  } catch (err) {
    console.error("Correo al supervisor falló:", err instanceof Error ? err.message : err);
  }
}
