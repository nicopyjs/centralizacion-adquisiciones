import { ESTILO, correoHtml, esc } from "@/lib/correo-html";
import { type DetalleOC, detalleOC } from "@/lib/defontana";
import { articulosSheetId, readRange } from "@/lib/google-sheets";

/**
 * Reporte de estado de un pedido para enviar por correo: qué llegó a bodega y de
 * qué OC, con sus partes de entrada y facturas, y qué falta por llegar. Es lo
 * mismo que ve Adquisiciones en Gestión de Pedidos, armado en el servidor con
 * lo guardado en la planilla y lo que dice Defontana.
 */

const str = (v: unknown) => (typeof v === "string" ? v.trim() : v == null ? "" : String(v).trim());
const num = (v: unknown) => Number(v) || 0;

export type LineaReporte = {
  nombre: string;
  codigo: string;
  unidad: string;
  pedida: number;
  recibida: number;
  /** "YYYY-MM-DD" ("" = sin fecha) */
  fechaBodega: string;
  fechaEntrega: string;
  recepcionadoPor: string;
  /** N° de OC asociada ("" = sin OC). */
  oc: string;
  /** Partes de entrada, consumos y facturas anotados en la planilla para esta línea. */
  marcas: string[];
};

export type ReportePedido = {
  folio: string;
  area: string;
  centro: string;
  solicitante: string;
  presupuesto: string;
  fechaPedido: string;
  lineas: LineaReporte[];
  /** Datos de cada OC en Defontana; null si no se pudo leer. */
  ocs: Record<string, DetalleOC | null>;
};

/** «PECD-288/OC-4791/FC-123» → ["PE_CD 288", "factura 123"]. */
function marcasDe(consumo: string): string[] {
  const m: string[] = [];
  for (const x of consumo.matchAll(/PECD-(\d+)/g)) m.push(`PE_CD ${x[1]}`);
  for (const x of consumo.matchAll(/\bCI-(\d+)/g)) m.push(`CI ${x[1]}`);
  for (const x of consumo.matchAll(/\bFC-([\w.]+)/g)) m.push(`factura ${x[1]}`);
  return [...new Set(m)];
}

/** null si el pedido no existe o no tiene artículos vigentes. */
export async function armarReporte(folio: string): Promise<ReportePedido | null> {
  const filas = (await readRange(articulosSheetId(), "Pedidos!A2:AB")).filter(
    (f) => str(f[0]) === folio
  );
  if (filas.length === 0) return null;
  const cab = filas[0];
  const lineas: LineaReporte[] = filas
    .filter((f) => str(f[25]) === "")
    .map((f) => ({
      nombre: str(f[12]),
      codigo: str(f[11]),
      unidad: str(f[13]),
      pedida: num(f[14]),
      recibida: num(f[16]),
      fechaBodega: str(f[20]),
      fechaEntrega: str(f[21]),
      recepcionadoPor: str(f[18]),
      oc: str(f[26]),
      marcas: marcasDe(str(f[17])),
    }));
  if (lineas.length === 0) return null;

  const numeros = [...new Set(lineas.map((l) => l.oc).filter((o) => /^\d+$/.test(o)))];
  const ocs: Record<string, DetalleOC | null> = {};
  // De 4 en 4 para no saturar a Defontana.
  for (let i = 0; i < numeros.length; i += 4) {
    await Promise.all(
      numeros.slice(i, i + 4).map(async (n) => {
        ocs[n] = await detalleOC(Number(n)).catch(() => null);
      })
    );
  }
  return {
    folio,
    area: str(cab[3]),
    centro: str(cab[4]),
    solicitante: str(cab[2]),
    presupuesto: filas.map((f) => str(f[27])).find(Boolean) ?? "",
    fechaPedido: str(cab[1]).slice(0, 10),
    lineas,
    ocs,
  };
}

// --- Presentación ------------------------------------------------------------

const clp = (n: number) => `${n < 0 ? "-" : ""}$${Math.abs(Math.round(n)).toLocaleString("es-CL")}`;
const cant = (n: number, u: string) => `${n.toLocaleString("es-CL")}${u ? ` ${u}` : ""}`;
/** "2026-11-27" → "27-11-2026"; lo que no calza se deja tal cual. */
const fecha = (f: string) => (/^\d{4}-\d{2}-\d{2}/.test(f) ? f.slice(0, 10).split("-").reverse().join("-") : f);

/** "2026-11-27" → "27-11". */
const fechaCorta = (f: string) => (/^\d{4}-\d{2}-\d{2}/.test(f) ? f.slice(5, 10).split("-").reverse().join("-") : f);

const estadoLinea = (l: LineaReporte) =>
  l.recibida >= l.pedida && l.pedida > 0 ? "completo" : l.recibida > 0 ? "parcial" : "pendiente";

type Grupo = { oc: string; lineas: LineaReporte[] };

/** Líneas agrupadas por OC (las sin OC al final). */
function porOC(lineas: LineaReporte[]): Grupo[] {
  const m = new Map<string, LineaReporte[]>();
  for (const l of lineas) m.set(l.oc, [...(m.get(l.oc) ?? []), l]);
  return [...m.entries()]
    .sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : Number(a) - Number(b)))
    .map(([oc, ls]) => ({ oc, lineas: ls }));
}

/** Facturas y partes de entrada de una OC, en frases cortas. */
function documentosOC(d: DetalleOC | null): { facturas: string; inventario: string } {
  if (!d) return { facturas: "sin datos de Defontana", inventario: "" };
  const fact = d.documentos.map((x) =>
    /^NC|nota de cr/i.test(x.tipo)
      ? `NC ${x.numero} (${clp(-Math.abs(x.total))})`
      : `Factura ${x.numero} (${clp(x.total)})`
  );
  const inv = d.recepciones
    .filter((x) => /^(PE|PE_CD|CI)$/.test(x.tipo))
    .map((x) => `${x.tipo} ${x.numero}${x.fecha ? ` (${fecha(x.fecha)})` : ""}`);
  return {
    facturas: fact.length ? fact.join(" · ") : "sin factura",
    inventario: inv.join(" · "),
  };
}

function resumen(r: ReportePedido) {
  const completas = r.lineas.filter((l) => estadoLinea(l) === "completo").length;
  const parciales = r.lineas.filter((l) => estadoLinea(l) === "parcial").length;
  const faltan = r.lineas.filter((l) => estadoLinea(l) !== "completo");
  const estado =
    completas === r.lineas.length ? "Completo" : completas + parciales === 0 ? "Pendiente" : "Parcial";
  return { completas, parciales, faltan, estado };
}

/** Frase corta para la lista de «Reportes enviados» del panel. */
export function etiquetaReporte(r: ReportePedido): { oc: string; nota: string } {
  const s = resumen(r);
  return {
    oc: Object.keys(r.ocs).join(", ") || "—",
    nota: `${s.estado} · ${s.completas} de ${r.lineas.length} artículos`,
  };
}

/** Texto del aviso de pendiente de una línea: qué falta y a qué OC se espera. */
function dondeFalta(l: LineaReporte, r: ReportePedido): string {
  if (!l.oc) return "sin OC asociada todavía";
  const d = r.ocs[l.oc];
  return `OC ${l.oc}${d ? ` · ${d.proveedor} · ${d.estado}` : ""}`;
}

export function textoReporte(r: ReportePedido, comentario: string): string {
  const s = resumen(r);
  const salida: string[] = [
    "Estimados,",
    "",
    `Estado del pedido ${r.folio} (${r.centro}): ${s.estado}. ` +
      `${s.completas} de ${r.lineas.length} artículos completos.`,
    ...(r.presupuesto ? [`N° de presupuesto: ${r.presupuesto}`] : []),
    ...(comentario ? ["", comentario] : []),
  ];
  const llegaron = r.lineas.filter((l) => l.recibida > 0);
  if (llegaron.length) {
    salida.push("", "LLEGÓ A BODEGA");
    for (const g of porOC(llegaron)) {
      const d = g.oc ? r.ocs[g.oc] : null;
      if (g.oc) {
        const doc = documentosOC(d);
        salida.push(
          "",
          `OC ${g.oc}${d ? ` · ${d.proveedor} · ${d.estado}` : ""}`,
          `  Facturas: ${doc.facturas}${doc.inventario ? ` | Partes de entrada: ${doc.inventario}` : ""}`
        );
      } else {
        salida.push("", "Sin OC asociada");
      }
      for (const l of g.lineas) {
        const extra = [
          l.fechaBodega ? `bodega ${fechaCorta(l.fechaBodega)}` : "",
          l.fechaEntrega ? `entregado ${fechaCorta(l.fechaEntrega)}` : "",
          ...l.marcas,
        ].filter(Boolean);
        salida.push(
          `  - ${cant(l.recibida, l.unidad)} de ${l.pedida.toLocaleString("es-CL")} · ${l.nombre}` +
            (extra.length ? ` (${extra.join(", ")})` : "")
        );
      }
    }
  }
  if (s.faltan.length) {
    salida.push("", "FALTA POR LLEGAR");
    for (const l of s.faltan) {
      salida.push(
        `  - Faltan ${cant(l.pedida - l.recibida, l.unidad)} · ${l.nombre} → ${dondeFalta(l, r)}`
      );
    }
  }
  salida.push("", "Saludos,", "Adquisiciones");
  return salida.join("\n");
}

export function htmlReporte(
  r: ReportePedido,
  comentario: string,
  origen: string,
  /** Título y etiqueta propios (los avisos automáticos usan «Llegó parte de tu pedido», etc.). */
  opciones?: { titulo?: string; etiqueta?: string }
): string {
  const { NEGRO, TEXTO, GRIS, LINEA } = ESTILO;
  const s = resumen(r);
  const VERDE = "#047857";
  const AMBAR = "#b45309";
  const fila = (a: string, b: string, c: string) =>
    `<tr><td style="padding:7px 10px 7px 12px;border-bottom:1px solid ${LINEA};font-size:13px;color:${NEGRO};font-weight:bold;white-space:nowrap;vertical-align:top;width:108px">${esc(a)}</td>` +
    `<td style="padding:7px 8px 7px 0;border-bottom:1px solid ${LINEA};font-size:13px;color:${TEXTO};vertical-align:top">${b}</td>` +
    `<td style="padding:7px 0;border-bottom:1px solid ${LINEA};font-size:12px;color:${GRIS};vertical-align:top;text-align:right">${c}</td></tr>`;
  const titulo = (t: string, color: string) =>
    `<p style="margin:26px 0 8px;font-size:12px;font-weight:bold;letter-spacing:1px;text-transform:uppercase;color:${color}">${esc(t)}</p>`;

  let llegoHtml = "";
  const llegaron = r.lineas.filter((l) => l.recibida > 0);
  for (const g of porOC(llegaron)) {
    const d = g.oc ? r.ocs[g.oc] : null;
    let cabecera: string;
    if (g.oc) {
      const doc = documentosOC(d);
      cabecera =
        `<p style="margin:14px 0 4px;font-size:14px;font-weight:bold;color:${NEGRO}">OC ${esc(g.oc)}` +
        (d ? ` <span style="font-weight:normal;color:${TEXTO}">· ${esc(d.proveedor)} · ${esc(d.estado)}</span>` : "") +
        `</p><p style="margin:0 0 6px;font-size:12px;color:${GRIS}">` +
        `Facturas: <strong style="color:${doc.facturas === "sin factura" ? AMBAR : VERDE}">${esc(doc.facturas)}</strong>` +
        (doc.inventario ? ` &nbsp;|&nbsp; Partes de entrada: <strong style="color:${VERDE}">${esc(doc.inventario)}</strong>` : "") +
        (d && d.total ? ` &nbsp;|&nbsp; Total OC ${esc(clp(d.total))}` : "") +
        `</p>`;
    } else {
      cabecera = `<p style="margin:14px 0 6px;font-size:14px;font-weight:bold;color:${NEGRO}">Sin OC asociada</p>`;
    }
    const filas = g.lineas
      .map((l) => {
        const extra = [
          l.fechaBodega ? `bodega ${fechaCorta(l.fechaBodega)}` : "",
          l.fechaEntrega ? `entregado ${fechaCorta(l.fechaEntrega)}` : "",
          ...l.marcas,
        ].filter(Boolean);
        return fila(
          `${cant(l.recibida, l.unidad)} de ${l.pedida.toLocaleString("es-CL")}`,
          esc(l.nombre),
          esc(extra.join(" · "))
        );
      })
      .join("");
    llegoHtml +=
      cabecera +
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border-left:4px solid ${VERDE}">${filas}</table>`;
  }

  const faltanHtml = s.faltan.length
    ? titulo("Falta por llegar", AMBAR) +
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border-left:4px solid ${AMBAR}">` +
      s.faltan
        .map((l) =>
          fila(`Faltan ${cant(l.pedida - l.recibida, l.unidad)}`, esc(l.nombre), esc(dondeFalta(l, r)))
        )
        .join("") +
      `</table>`
    : "";

  const resumenHtml =
    `<p style="margin:0;font-size:15px;line-height:1.5;color:${TEXTO}">` +
    `<strong style="color:${VERDE}">${s.completas} de ${r.lineas.length}</strong> artículos completos` +
    (s.parciales ? `, <strong style="color:${AMBAR}">${s.parciales}</strong> con llegada parcial` : "") +
    (s.faltan.length - s.parciales > 0
      ? `, <strong style="color:${AMBAR}">${s.faltan.length - s.parciales}</strong> sin recibir`
      : "") +
    `.</p>`;

  return correoHtml({
    etiqueta: opciones?.etiqueta ?? `Pedido ${r.folio} · reporte de estado`,
    titulo:
      opciones?.titulo ??
      (s.estado === "Completo" ? "Pedido completo" : `Pedido ${s.estado.toLowerCase()}`),
    filas: [
      ["Centro de negocio", r.centro],
      ["Solicitante", r.solicitante],
      ...(r.presupuesto ? [["N° presupuesto", r.presupuesto] as [string, string]] : []),
      ["Pedido del", fecha(r.fechaPedido)],
    ],
    introduccion: comentario || undefined,
    htmlExtra:
      `<div style="margin-top:18px">${resumenHtml}</div>` +
      (llegaron.length ? titulo("Llegó a bodega", VERDE) + llegoHtml : "") +
      faltanHtml,
    boton: {
      texto: "Ver pedido",
      url: `${origen}/gestion-pedidos?pedido=${encodeURIComponent(r.folio)}`,
    },
  });
}
