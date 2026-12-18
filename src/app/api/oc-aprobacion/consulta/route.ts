import { NextResponse } from "next/server";
import { areasAprobador, puedeAprobar, puedeResponder } from "@/lib/aprobadores-oc";
import { correoHtml, logoIncrustado } from "@/lib/correo-html";
import { DESTINATARIO_ADQUISICIONES } from "@/lib/correos";
import { detalleOC } from "@/lib/defontana";
import { GoogleAuthError, enviarCorreo, getGoogleEmail, leerCorreoPedido } from "@/lib/google-oauth";
import { ocsPorAprobar } from "@/lib/oc-aprobacion";
import {
  aclararConsulta,
  leerConsultas,
  leerHistorial,
  marcarConsulta,
  ocsConConsultas,
  registrarEvento,
} from "@/lib/oc-consultas";
import { perfilDeEmail } from "@/lib/usuarios";
import { pdfDeOCConPedido } from "@/lib/oc-pdf-sello";

export const dynamic = "force-dynamic";

const clp = (n: number) => `$${Math.round(n).toLocaleString("es-CL")}`;
const error = (msg: string, status: number) => NextResponse.json({ error: msg }, { status });

const esc = (t: string) =>
  t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Tabla del correo: qué línea de la OC es, cantidad, precio neto y subtotal. */
function tablaLineas(
  numero: number,
  items: { linea: number; codigo: string; descripcion: string; cantidad: string; precio: string; subtotal: string }[]
): string {
  const celda = "padding:9px 8px;border-bottom:1px solid #e5e7eb;font-size:13px;vertical-align:top";
  const num = `${celda};text-align:right;white-space:nowrap`;
  const cab = "padding:6px 8px;font-size:11px;text-transform:uppercase;color:#6b7280;border-bottom:2px solid #e5e7eb";
  return (
    `<p style="margin:24px 0 8px;font-size:12px;font-weight:bold;letter-spacing:1px;text-transform:uppercase;color:#b91c1c">Líneas consultadas de la OC ${numero}</p>` +
    `<table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse">` +
    `<tr><th align="left" style="${cab}">Línea</th><th align="left" style="${cab}">Artículo</th>` +
    `<th align="right" style="${cab}">Cant.</th><th align="right" style="${cab}">Precio neto</th><th align="right" style="${cab}">Subtotal</th></tr>` +
    items
      .map(
        (i) =>
          `<tr><td style="${celda};font-weight:bold">${i.linea}</td>` +
          `<td style="${celda}">${esc(i.descripcion)}<br><span style="font-size:11px;color:#6b7280">${esc(i.codigo)}</span></td>` +
          `<td style="${num}">${i.cantidad}</td><td style="${num}">${i.precio}</td><td style="${num};font-weight:bold">${i.subtotal}</td></tr>`
      )
      .join("") +
    `</table>`
  );
}

/**
 * Correo de quien envió el pedido, para copiarlo en los avisos de la consulta. Sale de la cadena
 * guardada del pedido; sin ella no hay a quién copiar. Nunca repite al remitente ni a un destinatario.
 */
async function copiaSolicitante(folio: string, excluir: string[]): Promise<string[]> {
  if (!folio) return [];
  const solicitante = (await leerCorreoPedido(folio).catch(() => null))?.remitente?.trim().toLowerCase();
  if (!solicitante || excluir.some((e) => e.trim().toLowerCase() === solicitante)) return [];
  return [solicitante];
}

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
 * Solo admin: las consultas de todas las OC, incluidas las ya aprobadas, con su
 * conversación. La que tuvo movimiento más reciente va primero.
 */
export async function GET() {
  const email = await getGoogleEmail();
  if (!(await perfilDeEmail(email))?.admin) return error("No autorizado.", 403);
  try {
    const ocs = await Promise.all(
      (await ocsConConsultas()).map(async (numero) => {
        const [eventos, abiertas, d] = await Promise.all([
          leerHistorial(numero),
          leerConsultas(numero),
          detalleOC(numero).catch(() => null),
        ]);
        return {
          numero,
          proveedor: d?.proveedor ?? "",
          estado: d?.estado ?? "",
          abiertas: Object.keys(abiertas).map(Number),
          lineas: (d?.lineas ?? []).map((l) => ({ linea: l.linea, descripcion: l.descripcion })),
          eventos,
        };
      })
    );
    const ultimo = (o: (typeof ocs)[number]) => o.eventos.at(-1)?.ts ?? 0;
    return NextResponse.json({ ocs: ocs.filter((o) => o.eventos.length > 0).sort((a, b) => ultimo(b) - ultimo(a)) });
  } catch (err) {
    return error(err instanceof Error ? err.message : "No se pudieron leer las consultas.", 502);
  }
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
    if (!(await puedeAprobar(email))) return error("Tu cuenta solo puede ver las OC.", 403);
    const d = await detalleOC(numero);
    if (!d) return error("La OC no existe en Defontana.", 404);
    const elegidas = d.lineas.filter((l) => pedidas.includes(l.linea));
    if (elegidas.length === 0) return error("Los artículos ya no están en la OC. Actualiza.", 409);

    const datos: [string, string][] = [
      ["Pedido", oc.folio],
      ["OC", String(numero)],
      ["Proveedor", d.proveedor || oc.proveedor],
      ["Área", oc.area],
      ["Centro de negocio", d.centro || oc.centro],
      ["Fecha de emisión", d.fecha || oc.fecha],
      ["Total OC", clp(d.total)],
    ];
    // El N° de línea es la posición en la OC (el mismo orden del PDF y de la pantalla).
    const items = elegidas.map((l) => ({
      linea: d.lineas.indexOf(l) + 1,
      codigo: l.codigo,
      descripcion: l.descripcion,
      cantidad: l.pedida.toLocaleString("es-CL"),
      precio: clp(l.precio),
      subtotal: clp(l.pedida * l.precio),
    }));
    const pdf = await pdfDeOCConPedido(numero, oc.folio).catch(() => null);
    const url = oc.folio
      ? `${new URL(request.url).origin}/gestion-pedidos?pedido=${encodeURIComponent(oc.folio)}`
      : "";

    // El solicitante (quien envió el pedido) va con copia para que sepa qué se está preguntando de su pedido.
    const cc = await copiaSolicitante(oc.folio, [email, DESTINATARIO_ADQUISICIONES]);

    await enviarCorreo(email, {
      para: [DESTINATARIO_ADQUISICIONES],
      cc,
      asunto: `Consulta OC ${numero}${oc.folio ? ` · Pedido ${oc.folio}` : ""}`,
      texto: [
        "Estimados,",
        "",
        `Tengo una consulta antes de aprobar la OC ${numero}:`,
        "",
        mensaje,
        "",
        ...items.map(
          (i) =>
            `Línea ${i.linea} de la OC ${numero}: ${i.codigo} · ${i.descripcion} — Cantidad: ${i.cantidad} · Precio neto: ${i.precio} · Subtotal: ${i.subtotal}`
        ),
        "",
        ...datos.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`),
        "",
        "Saludos.",
      ].join("\n"),
      html: correoHtml({
        etiqueta: oc.folio ? `Pedido ${oc.folio}` : `OC ${numero}`,
        titulo: `Consulta sobre la OC ${numero}`,
        introduccion: `Tengo una consulta antes de aprobar la OC ${numero}:`,
        alerta: mensaje,
        filas: datos,
        htmlExtra: tablaLineas(numero, items),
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

/**
 * Responde una consulta o la da por aclarada; en ambos casos el texto queda en el
 * historial. Pueden hacerlo quienes aprueban y Adquisiciones (con acceso a la OC).
 * Body: { numero, linea, texto, aclarar }.
 */
export async function PATCH(request: Request) {
  const body = await request.json().catch(() => null);
  const numero = Number(body?.numero);
  const linea = Number(body?.linea);
  const texto = String(body?.texto ?? "").trim();
  const aclarar = body?.aclarar === true;
  if (!Number.isInteger(numero) || !Number.isInteger(linea)) return error("Datos inválidos.", 400);
  if (!texto || texto.length > 2000) {
    return error(
      aclarar ? "Escribe por qué queda aclarada (máximo 2000 caracteres)." : "Escribe la respuesta (máximo 2000 caracteres).",
      400
    );
  }
  try {
    const a = await acceso(numero);
    if ("fallo" in a) return a.fallo;
    const { email, oc } = a;
    if (!(await puedeResponder(email))) return error("Tu cuenta solo puede ver las OC.", 403);
    const consulta = (await leerConsultas(numero))[String(linea)];
    if (!consulta) return error("Esa consulta ya está aclarada. Actualiza.", 409);

    await registrarEvento(numero, {
      tipo: aclarar ? "aclarado" : "respuesta",
      lineas: [linea],
      por: email,
      ts: Date.now(),
      texto,
    });
    if (aclarar) await aclararConsulta(numero, linea);

    // Avisa a la otra parte: a quien preguntó o, si escribe él, a Adquisiciones.
    // Lo escrito ya quedó guardado, así que un correo que falla no es un error.
    const para = email.toLowerCase() === consulta.por.toLowerCase() ? DESTINATARIO_ADQUISICIONES : consulta.por;
    const titulo = `${aclarar ? "Consulta aclarada" : "Respuesta a la consulta"} de la OC ${numero}`;
    const avisado = await enviarCorreo(email, {
      para: [para],
      cc: await copiaSolicitante(oc.folio, [email, para]),
      asunto: `${titulo}${oc.folio ? ` · Pedido ${oc.folio}` : ""}`,
      texto: [titulo, "", `Línea ${linea}. Consulta: ${consulta.mensaje}`, "", texto].join("\n"),
      html: correoHtml({
        etiqueta: oc.folio ? `Pedido ${oc.folio}` : `OC ${numero}`,
        titulo,
        introduccion: `Línea ${linea}. Consulta: ${consulta.mensaje}`,
        alerta: texto,
        filas: [
          ["Pedido", oc.folio],
          ["OC", String(numero)],
          ["Proveedor", oc.proveedor],
        ],
        boton: { texto: "Ver en Aprobación OC", url: `${new URL(request.url).origin}/aprobacion-oc` },
      }),
      imagenes: [logoIncrustado()],
    }).then(
      () => true,
      (err) => {
        console.error("Aviso de consulta falló:", err instanceof Error ? err.message : err);
        return false;
      }
    );
    return NextResponse.json({ ok: true, avisado });
  } catch (err) {
    return error(err instanceof Error ? err.message : "No se pudo guardar.", 502);
  }
}
