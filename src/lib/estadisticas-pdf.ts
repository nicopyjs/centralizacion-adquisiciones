import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";

export type Fila = { concepto: string; valor: number | null; pct?: number | null; fuerte?: boolean; negativo?: boolean };

export type DatosPdf = {
  nombre: string;
  rut: string;
  /** dd-mm-aaaa */
  fecha: string;
  lineaPactada: number | null;
  /** Lo usado de la línea: facturas + cheques + tarjeta − anticipos. */
  usada: number;
  obligacion: { filas: Fila[]; total: number; ocVivasPct: number | null; urgente: boolean; incompleto: boolean };
  compras: { filas: Fila[]; total: number; hasta: string } | null;
  capacidad: { facturado: number; filas: Fila[] } | null;
  oc: { estado: string; cantidad: number; total: number }[] | null;
};

const NAVY = rgb(0.059, 0.09, 0.165);
const GRIS = rgb(0.4, 0.45, 0.52);
const LINEA = rgb(0.85, 0.87, 0.9);
const PISTA = rgb(0.93, 0.95, 0.97);
const AMARILLO = rgb(0.91, 0.76, 0.16);
const AZUL = rgb(0.23, 0.51, 0.96);
const VERDE = rgb(0.06, 0.73, 0.51);
const ROJO = rgb(0.97, 0.44, 0.44);

const clp = (n: number) => `${n < 0 ? "-" : ""}$${Math.abs(Math.round(n)).toLocaleString("es-CL")}`;
/** Helvetica solo trae el alfabeto latino: lo demás se cambia por «?» en vez de romper el PDF. */
const limpio = (s: string) => s.replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");
const pct = (v: number, t: number) => (t > 0 ? (v / t) * 100 : 0);

type Tipos = { normal: PDFFont; negrita: PDFFont };

/** Dibuja una tarjeta con título y devuelve la y (desde abajo) donde empieza el contenido. */
function tarjeta(p: PDFPage, t: Tipos, x: number, yTop: number, w: number, h: number, titulo: string) {
  p.drawRectangle({ x, y: yTop - h, width: w, height: h, borderColor: LINEA, borderWidth: 0.8, color: rgb(1, 1, 1) });
  p.drawRectangle({ x, y: yTop - 3, width: w, height: 3, color: AMARILLO });
  p.drawText(limpio(titulo), { x: x + 12, y: yTop - 22, size: 10.5, font: t.negrita, color: NAVY });
  return yTop - 40;
}

function derecha(p: PDFPage, f: PDFFont, texto: string, xDer: number, y: number, size: number, color = NAVY) {
  const s = limpio(texto);
  p.drawText(s, { x: xDer - f.widthOfTextAtSize(s, size), y, size, font: f, color });
}

function encabezados(p: PDFPage, t: Tipos, y: number, cols: { texto: string; x: number; der?: boolean }[]) {
  for (const c of cols) {
    const s = c.texto.toUpperCase();
    const x = c.der ? c.x - t.negrita.widthOfTextAtSize(s, 7) : c.x;
    p.drawText(s, { x, y, size: 7, font: t.negrita, color: GRIS });
  }
  p.drawLine({ start: { x: cols[0].x, y: y - 5 }, end: { x: cols[cols.length - 1].x, y: y - 5 }, thickness: 0.5, color: LINEA });
}

function barra(p: PDFPage, x: number, y: number, w: number, valor: number, color: ReturnType<typeof rgb>) {
  p.drawRectangle({ x, y: y - 1, width: w, height: 6, color: PISTA });
  const ancho = (w * Math.min(100, Math.max(0, valor))) / 100;
  if (ancho > 0.5) p.drawRectangle({ x, y: y - 1, width: ancho, height: 6, color });
}

const PASO = 16;

/** PDF de una página (carta apaisada) con el mismo contenido del modal de estadísticas comerciales. */
export async function generarPdfEstadisticas(d: DatosPdf, logo?: ArrayBuffer): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Estadisticas comerciales - ${limpio(d.nombre)}`);
  doc.setAuthor("Centralizacion Adquisiciones - NEB Chile");
  const t: Tipos = { normal: await doc.embedFont(StandardFonts.Helvetica), negrita: await doc.embedFont(StandardFonts.HelveticaBold) };
  const W = 792;
  const H = 612;
  const p = doc.addPage([W, H]);
  const M = 32;

  // Encabezado: logo a la izquierda, título y fecha a la derecha, filete amarillo.
  if (logo) {
    try {
      const img = await doc.embedJpg(logo);
      const alto = 46;
      p.drawImage(img, { x: M - 6, y: H - M - alto + 6, width: (img.width / img.height) * alto, height: alto });
    } catch {
      // sin logo
    }
  }
  derecha(p, t.negrita, "ESTADÍSTICAS COMERCIALES", W - M, H - M - 8, 15, NAVY);
  derecha(p, t.normal, `Emitido el ${d.fecha}`, W - M, H - M - 23, 8.5, GRIS);
  p.drawRectangle({ x: M, y: H - M - 44, width: W - 2 * M, height: 2, color: AMARILLO });

  // Proveedor + línea.
  const yProv = H - M - 68;
  p.drawText(limpio(d.nombre), { x: M, y: yProv, size: 20, font: t.negrita, color: NAVY });
  p.drawText(`RUT ${limpio(d.rut)}`, { x: M, y: yProv - 15, size: 9, font: t.normal, color: GRIS });

  const lp = d.lineaPactada;
  const conLinea = lp !== null && lp > 0;
  const kpis: { etiqueta: string; valor: string; color: ReturnType<typeof rgb> }[] = [
    { etiqueta: "LÍNEA PACTADA", valor: conLinea ? clp(lp!) : "Sin línea", color: NAVY },
    { etiqueta: "USADA", valor: clp(d.usada), color: NAVY },
    {
      etiqueta: conLinea ? "LÍNEA DISPONIBLE" : "DEUDA NETA",
      valor: conLinea ? clp(lp! - d.usada) : clp(d.usada),
      color: !conLinea ? NAVY : lp! - d.usada < 0 ? rgb(0.75, 0.12, 0.12) : rgb(0.02, 0.45, 0.33),
    },
  ];
  const kw = 138;
  const kx0 = W - M - kpis.length * kw - (kpis.length - 1) * 8;
  kpis.forEach((k, i) => {
    const x = kx0 + i * (kw + 8);
    p.drawRectangle({ x, y: yProv - 22, width: kw, height: 40, color: PISTA });
    p.drawText(k.etiqueta, { x: x + 10, y: yProv + 8, size: 6.8, font: t.negrita, color: GRIS });
    p.drawText(limpio(k.valor), { x: x + 10, y: yProv - 12, size: 13, font: t.negrita, color: k.color });
  });
  if (conLinea) {
    const usadoPct = Math.min(100, Math.max(0, pct(d.usada, lp!)));
    p.drawText(`${usadoPct.toFixed(0)}% de la línea usada`, { x: M, y: yProv - 30, size: 8, font: t.normal, color: GRIS });
  }

  // Rejilla 2 × 2.
  const top = H - M - 118;
  const gap = 12;
  const cw = (W - 2 * M - gap) / 2;
  const ch = (top - M - 20 - gap) / 2;
  const xs = [M, M + cw + gap];
  const ys = [top, top - ch - gap];

  // 1) Obligación comercial actual.
  {
    const x = xs[0];
    let y = tarjeta(p, t, x, ys[0], cw, ch, "Obligación comercial actual");
    const cI = x + 200;
    const cB = x + 214;
    const cP = x + 330;
    encabezados(p, t, y, [
      { texto: "Concepto", x: x + 12 },
      { texto: "Importe", x: cI, der: true },
      { texto: "%", x: cP, der: true },
      { texto: "Observación", x: x + cw - 12, der: true },
    ]);
    y -= 19;
    for (const f of d.obligacion.filas) {
      const fuente = f.fuerte ? t.negrita : t.normal;
      p.drawText(limpio(f.concepto), { x: x + 12, y, size: 9, font: fuente, color: NAVY });
      derecha(p, fuente, f.valor === null ? "sin dato" : clp(f.valor), cI, y, 9);
      if (f.valor !== null) {
        const v = pct(f.valor, d.obligacion.total);
        barra(p, cB, y, 70, v, AZUL);
        derecha(p, fuente, `${v.toFixed(1)}%`, cP, y, 9);
      }
      if (f.concepto.startsWith("OC vivas") && d.obligacion.ocVivasPct !== null && !d.obligacion.incompleto) {
        const txt = d.obligacion.urgente ? "REVISAR URGENTE" : "HACER SEGUIMIENTO";
        const w = t.negrita.widthOfTextAtSize(txt, 6.5) + 12;
        p.drawRectangle({ x: x + cw - 12 - w, y: y - 4, width: w, height: 13, color: d.obligacion.urgente ? rgb(0.99, 0.89, 0.89) : rgb(0.99, 0.95, 0.8) });
        p.drawText(txt, { x: x + cw - 12 - w + 6, y: y, size: 6.5, font: t.negrita, color: d.obligacion.urgente ? rgb(0.6, 0.1, 0.1) : rgb(0.6, 0.35, 0.02) });
      }
      y -= PASO;
    }
    p.drawLine({ start: { x: x + 12, y: y + 11 }, end: { x: x + cw - 12, y: y + 11 }, thickness: 1, color: NAVY });
    p.drawText("Total comprometido", { x: x + 12, y: y - 3, size: 9.5, font: t.negrita, color: NAVY });
    derecha(p, t.negrita, clp(d.obligacion.total), cI, y - 3, 9.5);
    if (d.obligacion.incompleto) p.drawText("Incompleto: falta algún dato", { x: cB, y: y - 3, size: 8, font: t.negrita, color: rgb(0.7, 0.4, 0.02) });
  }

  // 2) Evolución de compras.
  {
    const x = xs[1];
    let y = tarjeta(p, t, x, ys[0], cw, ch, "Evolución de compras (IVA incl.)");
    if (!d.compras) {
      p.drawText("No se pudo leer la contabilidad.", { x: x + 12, y, size: 9, font: t.normal, color: GRIS });
    } else {
      const cI = x + 190;
      const cB = x + 214;
      const cP = x + 330;
      encabezados(p, t, y, [
        { texto: "Período", x: x + 12 },
        { texto: "Importe", x: cI, der: true },
        { texto: "%", x: cP, der: true },
      ]);
      y -= 19;
      for (const f of d.compras.filas) {
        p.drawText(limpio(f.concepto), { x: x + 12, y, size: 9, font: t.normal, color: NAVY });
        derecha(p, t.normal, clp(f.valor ?? 0), cI, y, 9);
        const v = pct(f.valor ?? 0, d.compras.total);
        barra(p, cB, y, 70, v, VERDE);
        derecha(p, t.normal, `${v.toFixed(1)}%`, cP, y, 9);
        y -= PASO;
      }
      p.drawLine({ start: { x: x + 12, y: y + 11 }, end: { x: x + cw - 12, y: y + 11 }, thickness: 1, color: NAVY });
      p.drawText("Total", { x: x + 12, y: y - 3, size: 9.5, font: t.negrita, color: NAVY });
      derecha(p, t.negrita, clp(d.compras.total), cI, y - 3, 9.5);
      p.drawText(`Facturas menos notas de crédito, según la contabilidad hasta el ${d.compras.hasta.split("-").reverse().join("-")}.`, {
        x: x + 12,
        y: ys[0] - ch + 10,
        size: 6.8,
        font: t.normal,
        color: GRIS,
      });
    }
  }

  // 3) Capacidad de pago.
  {
    const x = xs[0];
    let y = tarjeta(p, t, x, ys[1], cw, ch, "Evolución año actual: capacidad de pago");
    if (!d.capacidad) {
      p.drawText("No se pudo leer la contabilidad.", { x: x + 12, y, size: 9, font: t.normal, color: GRIS });
    } else {
      const cI = x + 200;
      const cB = x + 214;
      const cP = x + 330;
      encabezados(p, t, y, [
        { texto: "Concepto", x: x + 12 },
        { texto: "Importe", x: cI, der: true },
        { texto: "%", x: cP, der: true },
      ]);
      y -= 19;
      p.drawText("Compras facturadas", { x: x + 12, y, size: 9, font: t.negrita, color: NAVY });
      derecha(p, t.negrita, clp(d.capacidad.facturado), cI, y, 9);
      y -= PASO;
      for (const f of d.capacidad.filas) {
        p.drawText(limpio(f.concepto), { x: x + 12, y, size: 9, font: t.normal, color: NAVY });
        derecha(p, t.normal, f.valor === null ? "sin dato" : clp(f.valor), cI, y, 9);
        if (f.valor !== null) {
          const v = pct(f.valor, d.capacidad.facturado);
          barra(p, cB, y, 70, v, VERDE);
          derecha(p, t.normal, `${v.toFixed(1)}%`, cP, y, 9);
        }
        y -= PASO;
      }
    }
  }

  // 4) Gestión de OC.
  {
    const x = xs[1];
    let y = tarjeta(p, t, x, ys[1], cw, ch, "Evolución año actual: gestión de OC");
    if (!d.oc) {
      p.drawText("No se pudo consultar Defontana.", { x: x + 12, y, size: 9, font: t.normal, color: GRIS });
    } else {
      const cN = x + 190;
      const cI = x + 270;
      const cB = x + 284;
      const cP = x + cw - 12;
      const totalOc = d.oc.reduce((a, e) => a + e.total, 0);
      encabezados(p, t, y, [
        { texto: "Estado", x: x + 12 },
        { texto: "OC", x: cN, der: true },
        { texto: "Importe", x: cI, der: true },
        { texto: "%", x: cP, der: true },
      ]);
      y -= 19;
      for (const e of d.oc) {
        p.drawText(limpio(e.estado), { x: x + 12, y, size: 9, font: t.normal, color: NAVY });
        derecha(p, t.normal, String(e.cantidad), cN, y, 9);
        derecha(p, t.normal, clp(e.total), cI, y, 9);
        const v = pct(e.total, totalOc);
        barra(p, cB, y, 40, v, ROJO);
        derecha(p, t.normal, `${v.toFixed(1)}%`, cP, y, 9);
        y -= PASO;
      }
      p.drawLine({ start: { x: x + 12, y: y + 11 }, end: { x: x + cw - 12, y: y + 11 }, thickness: 1, color: NAVY });
      p.drawText("Total", { x: x + 12, y: y - 3, size: 9.5, font: t.negrita, color: NAVY });
      derecha(p, t.negrita, String(d.oc.reduce((a, e) => a + e.cantidad, 0)), cN, y - 3, 9.5);
      derecha(p, t.negrita, clp(totalOc), cI, y - 3, 9.5);
    }
  }

  p.drawText("Centralización Adquisiciones - NEB Chile. Cifras según Defontana y la contabilidad a la fecha de emisión.", {
    x: M,
    y: M - 4,
    size: 7,
    font: t.normal,
    color: GRIS,
  });
  return doc.save();
}
