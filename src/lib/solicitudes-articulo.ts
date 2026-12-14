import { db } from "@/lib/chat";
import { correoHtml, logoIncrustado } from "@/lib/correo-html";
import { type AdjuntoSaliente, enviarCorreo } from "@/lib/google-oauth";

/**
 * Solicitudes de artículos que no existen en Defontana. El solicitante la manda
 * con su cotización; quien crea artículos la crea (o la rechaza) y recién
 * entonces se puede pedir.
 */
export type SolicitudArticulo = {
  id: string;
  nombre: string;
  unidad: string;
  detalle: string;
  solicitante: string;
  ts: number;
  cotizacion: { id: string; nombre: string; mime: string };
  estado: "pendiente" | "creado" | "rechazado";
  codigo?: string;
  motivo?: string;
  /** Folio del pedido que lleva este artículo como línea «por crear». */
  pedidoId?: string;
};

/** Quien crea los artículos (Diego). Se puede cambiar con RESPONSABLE_ARTICULOS. */
const RESPONSABLE_ARTICULOS = process.env.RESPONSABLE_ARTICULOS || "dsuazo@nebchile.cl";

const CLAVE = "solicitudes:articulo";
const ORIGEN_APP = "https://centralizacion-adquisiciones.vercel.app";

export async function listarSolicitudes(): Promise<SolicitudArticulo[]> {
  const todas = await db().hgetall<Record<string, SolicitudArticulo>>(CLAVE);
  return Object.values(todas ?? {}).sort((a, b) => b.ts - a.ts);
}

export async function leerSolicitud(id: string): Promise<SolicitudArticulo | null> {
  return (await db().hget<SolicitudArticulo>(CLAVE, id)) ?? null;
}

export async function guardarSolicitud(s: SolicitudArticulo): Promise<void> {
  await db().hset(CLAVE, { [s.id]: s });
}

/** Normaliza un nombre para compararlo sin tildes ni mayúsculas. */
const normNombre = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Si un artículo recién creado atendía una solicitud ligada a ese pedido, la marca
 * como creada y avisa a quien la pidió. Nunca lanza.
 */
export async function cerrarSolicitudDeLinea(
  desde: string | null,
  pedidoId: string,
  nombreSolicitado: string,
  codigo: string,
  nombreCreado: string
): Promise<void> {
  try {
    const s = (await listarSolicitudes()).find(
      (x) =>
        x.estado === "pendiente" &&
        x.pedidoId === pedidoId &&
        normNombre(x.nombre) === normNombre(nombreSolicitado)
    );
    if (!s) return;
    const creada: SolicitudArticulo = { ...s, estado: "creado", nombre: nombreCreado, codigo };
    await guardarSolicitud(creada);
    if (desde) await avisarSolicitudResuelta(desde, creada);
  } catch (err) {
    console.error("No se pudo cerrar la solicitud de la línea:", err instanceof Error ? err.message : err);
  }
}

async function correo(
  desde: string,
  para: string,
  asunto: string,
  titulo: string,
  parrafos: string[],
  boton: { texto: string; url: string },
  adjuntos: AdjuntoSaliente[] = []
): Promise<boolean> {
  if (process.env.AVISOS_CORREO === "0") return false;
  try {
    await enviarCorreo(desde, {
      para: [para],
      cc: [],
      asunto,
      texto: [...parrafos, "", `${boton.texto}: ${boton.url}`].join("\n"),
      html: correoHtml({ etiqueta: "Artículos", titulo, parrafos, boton }),
      imagenes: [logoIncrustado()],
      adjuntos,
    });
    return true;
  } catch (err) {
    console.error("Correo de solicitud de artículo falló:", err instanceof Error ? err.message : err);
    return false;
  }
}

/** Pide la creación a quien crea artículos, con la cotización adjunta. Nunca lanza. */
export function avisarSolicitudNueva(s: SolicitudArticulo, cotizacion: AdjuntoSaliente) {
  return correo(
    s.solicitante,
    RESPONSABLE_ARTICULOS,
    `Crear artículo: ${s.nombre}`,
    "Solicitud de artículo nuevo",
    [
      `${s.solicitante} pide crear «${s.nombre}» (unidad ${s.unidad}).`,
      s.detalle,
      "Va adjunta la cotización.",
    ].filter(Boolean),
    { texto: "Revisar solicitud", url: `${ORIGEN_APP}/gestion-pedidos` },
    [cotizacion]
  );
}

/** Le cuenta al solicitante que su artículo ya existe (o por qué no). Nunca lanza. */
export function avisarSolicitudResuelta(desde: string, s: SolicitudArticulo) {
  const creado = s.estado === "creado";
  return correo(
    desde,
    s.solicitante,
    creado ? `Artículo creado: ${s.codigo} · ${s.nombre}` : `Artículo no creado: ${s.nombre}`,
    creado ? `Ya puedes pedir ${s.codigo}` : "Tu solicitud fue rechazada",
    creado
      ? [`Se creó «${s.nombre}» con el código ${s.codigo}.`, "Ya puedes agregarlo a tu pedido."]
      : [`No se creó «${s.nombre}».`, `Motivo: ${s.motivo}`],
    { texto: "Hacer el pedido", url: `${ORIGEN_APP}/enviar-pedido` }
  );
}
