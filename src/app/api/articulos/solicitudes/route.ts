import { NextResponse } from "next/server";
import { leerAdjuntos } from "@/lib/adjuntos";
import { haySesion } from "@/lib/auth";
import { carpetaDePedido, descargarArchivo, subirArchivo } from "@/lib/drive";
import { getGoogleEmail } from "@/lib/google-oauth";
import {
  type SolicitudArticulo,
  avisarSolicitudNueva,
  avisarSolicitudResuelta,
  guardarSolicitud,
  leerSolicitud,
  listarSolicitudes,
} from "@/lib/solicitudes-articulo";

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

function error(mensaje: string, status = 400) {
  return NextResponse.json({ error: mensaje }, { status });
}

/**
 * GET                  mis solicitudes
 * GET ?todas=1         todas (solo Adquisiciones)
 * GET ?cotizacion=id   archivo de la cotización (quien la pidió o Adquisiciones)
 */
export async function GET(request: Request) {
  const email = await getGoogleEmail();
  if (!email) return error("No autorizado.", 401);
  const sp = new URL(request.url).searchParams;
  try {
    const id = sp.get("cotizacion");
    if (id) {
      const s = await leerSolicitud(id);
      if (!s || (s.solicitante !== email && !(await haySesion()))) {
        return error("No autorizado.", 401);
      }
      const drive = await descargarArchivo(s.cotizacion.id);
      const enLinea =
        /^image\/(?!svg)/.test(s.cotizacion.mime) || s.cotizacion.mime === "application/pdf";
      return new Response(drive.body, {
        headers: {
          "Content-Type": s.cotizacion.mime,
          "Content-Disposition": `${enLinea ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(s.cotizacion.nombre)}`,
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    const todas = sp.get("todas") === "1";
    if (todas && !(await haySesion())) return error("No autorizado.", 401);
    const lista = await listarSolicitudes();
    return NextResponse.json({
      solicitudes: todas ? lista : lista.filter((s) => s.solicitante === email),
    });
  } catch (err) {
    return error(err instanceof Error ? err.message : "Error desconocido", 500);
  }
}

/** FormData: nombre, unidad, detalle, archivo (la cotización, obligatoria). */
export async function POST(request: Request) {
  const email = await getGoogleEmail();
  if (!email) return error("Inicia sesión con tu cuenta @nebchile.cl para pedir un artículo.", 401);
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return error("Datos inválidos.");
  }
  const nombre = str(form.get("nombre")).toUpperCase().slice(0, 200);
  const unidad = str(form.get("unidad")).toUpperCase().slice(0, 10) || "UN";
  const detalle = str(form.get("detalle")).slice(0, 1000);
  if (!nombre) return error("Escribe el nombre del artículo.");
  const leidos = await leerAdjuntos(form);
  if (!leidos.ok) return error(leidos.error, leidos.status);
  const cotizacion = leidos.adjuntos[0];
  if (!cotizacion) return error("Adjunta la cotización.");

  try {
    const carpeta = await carpetaDePedido("solicitudes de articulos");
    const archivoId = await subirArchivo(carpeta, cotizacion.nombre, cotizacion.mime, cotizacion.datos);
    const solicitud: SolicitudArticulo = {
      id: crypto.randomUUID(),
      nombre,
      unidad,
      detalle,
      solicitante: email,
      ts: Date.now(),
      cotizacion: { id: archivoId, nombre: cotizacion.nombre, mime: cotizacion.mime },
      estado: "pendiente",
    };
    await guardarSolicitud(solicitud);
    const correoEnviado = await avisarSolicitudNueva(solicitud, cotizacion);
    return NextResponse.json({ ok: true, correoEnviado });
  } catch (err) {
    return error(err instanceof Error ? err.message : "Error desconocido", 500);
  }
}

/** Rechaza una solicitud pendiente. Body: { id, motivo }. Solo Adquisiciones. */
export async function PATCH(request: Request) {
  if (!(await haySesion())) return error("No autorizado.", 401);
  const body = (await request.json().catch(() => ({}))) as { id?: unknown; motivo?: unknown };
  const motivo = str(body.motivo).slice(0, 500);
  if (!motivo) return error("Escribe el motivo del rechazo.");
  try {
    const s = await leerSolicitud(str(body.id));
    if (!s || s.estado !== "pendiente") return error("Esa solicitud ya no está pendiente.", 409);
    const rechazada: SolicitudArticulo = { ...s, estado: "rechazado", motivo };
    await guardarSolicitud(rechazada);
    const email = await getGoogleEmail();
    const correoEnviado = email ? await avisarSolicitudResuelta(email, rechazada) : false;
    return NextResponse.json({ ok: true, correoEnviado });
  } catch (err) {
    return error(err instanceof Error ? err.message : "Error desconocido", 500);
  }
}
