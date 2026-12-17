import { NextResponse } from "next/server";
import { haySesion } from "@/lib/auth";
import {
  CODIGO_ARTICULO_MANUAL,
  ambienteDefontana,
  buscarProveedores,
  categoriaCreable,
  categoriasArticulo,
  condicionesPago,
  crearArticulo,
  crearOC,
  formatearRut,
  unidadesArticulo,
} from "@/lib/defontana";
import {
  CLASIFICADORES_1,
  CLASIFICADORES_2,
  ESTADOS_OC,
  TIPOS_COMPRA_OC,
} from "@/lib/clasificadores";
import { MONEDAS_OC } from "@/lib/monedas";
import { avisarAlSolicitante, avisarSupervisorOC, listarNombres } from "@/lib/avisos";
import { registrarOCPendiente } from "@/lib/oc-aprobacion";
import { getGoogleEmail } from "@/lib/google-oauth";
import {
  articulosSheetId,
  asegurarColumnas,
  batchWriteRanges,
  readRange,
} from "@/lib/google-sheets";

const PEDIDOS_SHEET = "Pedidos";
const COL_OC = "AA"; // «OC asociada» (índice 26)

const str = (v: unknown) => (typeof v === "string" ? v.trim() : String(v ?? "").trim());
const esYMD = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

/** Fecha de hoy en Chile ("YYYY-MM-DD"). */
function hoyChile(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago" }).format(new Date());
}

/**
 * Crear una OC en Defontana a partir de artículos de un pedido.
 *
 * GET ?proveedor=texto   proveedores activos (nombre o RUT) con su condición de pago
 * GET                    catálogo de condiciones de pago y ambiente de Defontana
 */
export async function GET(request: Request) {
  if (!(await haySesion())) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  const proveedor = str(new URL(request.url).searchParams.get("proveedor"));
  try {
    if (proveedor) {
      if (proveedor.length < 2) return NextResponse.json({ proveedores: [] });
      return NextResponse.json({ proveedores: await buscarProveedores(proveedor) });
    }
    const [condiciones, categorias, unidades] = await Promise.all([
      condicionesPago(),
      categoriasArticulo(),
      unidadesArticulo(),
    ]);
    return NextResponse.json({
      condiciones,
      categorias,
      unidades,
      ambiente: ambienteDefontana(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

/**
 * Body: { pedidoId, proveedor (RUT), condicionPago, fechaRecepcion, exenta,
 *         lineas: [{ fila, precio }] }.
 * La cantidad, el centro de negocio y los clasificadores salen de la planilla.
 * Al crearse, la OC queda asociada a esas filas (columna «OC asociada»).
 */
export async function POST(request: Request) {
  if (!(await haySesion())) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  let body: {
    pedidoId?: unknown;
    proveedor?: unknown;
    condicionPago?: unknown;
    fechaRecepcion?: unknown;
    exenta?: unknown;
    lineas?: unknown;
    clasificador1?: unknown;
    clasificador2?: unknown;
    estado?: unknown;
    tipoCompra?: unknown;
    proveedorNombre?: unknown;
    moneda?: unknown;
    tipoCambio?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }
  const pedidoId = str(body.pedidoId);
  const proveedor = str(body.proveedor);
  const condicionPago = str(body.condicionPago);
  const fechaRecepcion = str(body.fechaRecepcion);
  // Campos personalizables editados en el diálogo; vacío = se usa el del pedido / no se envía.
  const estado = str(body.estado);
  const tipoCompra = str(body.tipoCompra);
  if (
    (estado && !ESTADOS_OC.includes(estado)) ||
    (tipoCompra && !TIPOS_COMPRA_OC.includes(tipoCompra))
  ) {
    return NextResponse.json({ error: "Estado o Tipo Compra inválido." }, { status: 400 });
  }
  const moneda = MONEDAS_OC.find((m) => m.codigo === (str(body.moneda) || "PESO"));
  if (!moneda) return NextResponse.json({ error: "Moneda inválida." }, { status: 400 });
  const tipoCambio = moneda.codigo === "PESO" ? 1 : Number(body.tipoCambio);
  if (!(tipoCambio >= moneda.tcMin && tipoCambio <= moneda.tcMax)) {
    return NextResponse.json(
      { error: `Revisa el tipo de cambio: para ${moneda.nombre} debe estar entre ${moneda.tcMin.toLocaleString("es-CL")} y ${moneda.tcMax.toLocaleString("es-CL")} pesos.` },
      { status: 400 }
    );
  }
  const entradas = (Array.isArray(body.lineas) ? body.lineas : []).map((l) => {
    const o = (l ?? {}) as { fila?: unknown; precio?: unknown; categoriaId?: unknown; unidad?: unknown };
    return {
      fila: Number(o.fila),
      precio: Number(o.precio),
      categoriaId: Number(o.categoriaId),
      unidad: str(o.unidad),
    };
  });
  if (
    !pedidoId ||
    !proveedor ||
    !condicionPago ||
    !esYMD(fechaRecepcion) ||
    entradas.length === 0 ||
    entradas.length > 200 ||
    entradas.some(
      (l) =>
        !Number.isInteger(l.fila) || l.fila < 2 || !Number.isFinite(l.precio) || l.precio <= 0
    ) ||
    new Set(entradas.map((l) => l.fila)).size !== entradas.length
  ) {
    return NextResponse.json(
      { error: "Datos inválidos: revisa proveedor, condición de pago, fecha y precios." },
      { status: 400 }
    );
  }

  try {
    const sheetId = articulosSheetId();
    const rows = await readRange(sheetId, `${PEDIDOS_SHEET}!A2:AA`);
    const delPedido = rows.filter((r) => str(r[0]) === pedidoId);
    if (delPedido.length === 0) {
      return NextResponse.json({ error: "Pedido no encontrado." }, { status: 404 });
    }
    if (["cerrado", "anulado"].includes(str(delPedido[0][23]).toLowerCase())) {
      return NextResponse.json(
        { error: "El pedido está cerrado o anulado. Reábrelo primero." },
        { status: 409 }
      );
    }

    const lineas = entradas.map((e) => ({ ...e, row: rows[e.fila - 2] }));
    for (const { row } of lineas) {
      if (!row || str(row[0]) !== pedidoId) {
        return NextResponse.json(
          { error: "El pedido cambió. Recarga la lista e inténtalo de nuevo." },
          { status: 409 }
        );
      }
      if (str(row[25]) !== "") {
        return NextResponse.json(
          { error: `«${str(row[12])}» está anulado: no va en una OC.` },
          { status: 400 }
        );
      }
      if (str(row[26]) !== "") {
        return NextResponse.json(
          {
            error: `«${str(row[12])}» ya está en la OC ${str(row[26])}. Quítala primero (Asociar OC → Quitar OC).`,
          },
          { status: 409 }
        );
      }
      if (str(row[11]) === "" || !(Number(row[14]) > 0)) {
        return NextResponse.json(
          { error: `«${str(row[12])}» no tiene código de artículo o cantidad.` },
          { status: 400 }
        );
      }
    }

    const cabecera = lineas[0].row;
    const centro = str(cabecera[5]);
    if (!centro) {
      return NextResponse.json({ error: "El pedido no tiene centro de negocio." }, { status: 400 });
    }

    // Artículos manuales (sin código en el catálogo): se crean en Defontana con
    // la categoría elegida, y el código nuevo se anota en la planilla de
    // inmediato, así un reintento no los duplica si la OC falla después.
    const manuales = lineas.filter(({ row }) => str(row[11]) === CODIGO_ARTICULO_MANUAL);
    if (manuales.length > 0) {
      return NextResponse.json(
        {
          error: `Primero crea estos artículos manuales en Defontana (botón «Crear artículo» de cada línea): ${manuales.map(({ row }) => `«${str(row[12])}»`).join(", ")}.`,
        },
        { status: 409 }
      );
    }
    const articulosCreados: { fila: number; codigo: string; categoria: string }[] = [];
    if (manuales.length > 0) {
      const [categorias, unidades] = await Promise.all([categoriasArticulo(), unidadesArticulo()]);
      for (const m of manuales) {
        const nombre = str(m.row[12]);
        if (!categorias.some((c) => c.id === m.categoriaId) || !categoriaCreable(m.categoriaId)) {
          return NextResponse.json(
            {
              error: `Elige la categoría de «${nombre}»: un artículo no se crea sin categoría.`,
            },
            { status: 400 }
          );
        }
        if (!unidades.some((u) => u.codigo === m.unidad)) {
          return NextResponse.json(
            { error: `Elige la unidad de «${nombre}» para crearlo en Defontana.` },
            { status: 400 }
          );
        }
      }
      for (const m of manuales) {
        const categoria = categorias.find((c) => c.id === m.categoriaId)!;
        const codigo = await crearArticulo({
          nombre: str(m.row[12]),
          unidad: m.unidad,
          categoriaId: m.categoriaId,
          precio: m.precio,
        });
        m.row[11] = codigo;
        m.row[10] = categoria.nombre;
        m.row[13] = m.unidad;
        articulosCreados.push({ fila: m.fila, codigo, categoria: categoria.nombre });
        await batchWriteRanges(sheetId, [
          {
            range: `${PEDIDOS_SHEET}!K${m.fila}:L${m.fila}`,
            values: [[categoria.nombre, codigo]],
          },
          { range: `${PEDIDOS_SHEET}!N${m.fila}`, values: [[m.unidad]] },
        ]);
      }
    }

    const clasif1 = "clasificador1" in body ? str(body.clasificador1) : str(cabecera[7]);
    const clasif2 = "clasificador2" in body ? str(body.clasificador2) : str(cabecera[8]);
    if (
      (clasif1 && clasif1 !== str(cabecera[7]) && !CLASIFICADORES_1.includes(clasif1)) ||
      (clasif2 && clasif2 !== str(cabecera[8]) && !CLASIFICADORES_2.includes(clasif2))
    ) {
      return NextResponse.json({ error: "Clasificador inválido." }, { status: 400 });
    }

    const { numero, omitidos, motivos } = await crearOC({
      proveedorRut: formatearRut(proveedor),
      centroNegocio: centro,
      condicionPago,
      fechaEmision: hoyChile(),
      fechaRecepcion,
      exenta: body.exenta === true,
      comentario: `Pedido ${pedidoId}`,
      codigoPedido: pedidoId,
      clasificador1: clasif1,
      clasificador2: clasif2,
      estado,
      tipoCompra,
      moneda: moneda.codigo,
      tipoCambio,
      lineas: lineas.map(({ row, precio }) => ({
        codigo: str(row[11]),
        cantidad: Number(row[14]),
        precio,
        comentario: str(row[12]),
      })),
    });

    // La OC ya existe en Defontana: si falla la planilla hay que avisar el N°.
    try {
      await asegurarColumnas(sheetId, PEDIDOS_SHEET, 27);
      await batchWriteRanges(sheetId, [
        { range: `${PEDIDOS_SHEET}!${COL_OC}1`, values: [["OC asociada"]] },
        ...lineas.map(({ fila }) => ({
          range: `${PEDIDOS_SHEET}!${COL_OC}${fila}`,
          values: [[String(numero)]],
        })),
      ]);
    } catch {
      return NextResponse.json(
        {
          error: `La OC ${numero} se creó en Defontana pero no se pudo asociar al pedido. Asóciala con «Asociar OC» (N° ${numero}).`,
        },
        { status: 502 }
      );
    }
    // Avisos (nunca fallan la creación): correo a quien hizo el pedido, correo aparte
    // al supervisor que aprueba, y la OC queda en vigilancia hasta que se apruebe.
    const area = str(cabecera[3]);
    const proveedorNombre = str(body.proveedorNombre);
    const yo = await getGoogleEmail().catch(() => null);
    await avisarAlSolicitante(
      pedidoId,
      area,
      `Adquisiciones creó la OC ${numero}${proveedorNombre ? ` (${proveedorNombre})` : ""} para tu pedido: ${listarNombres(lineas.map(({ row }) => str(row[12])))}. Queda pendiente de aprobación.`,
      undefined,
      {
        titulo: "Se creó la OC de tu pedido",
        introCorreo: `Adquisiciones creó la OC ${numero}${proveedorNombre ? ` a ${proveedorNombre}` : ""} para tu pedido. Queda pendiente de aprobación de un supervisor; te avisaremos cuando se apruebe. Adjuntamos el PDF.`,
        pdfOC: numero,
        correo: true,
      }
    );
    if (yo) {
      await avisarSupervisorOC({ numero, folio: pedidoId, area, proveedor: proveedorNombre || undefined, enviarDesde: yo });
      await registrarOCPendiente({ numero, folio: pedidoId, area, proveedor: proveedorNombre || undefined, enviadoPor: yo });
    }
    return NextResponse.json({
      ok: true,
      oc: numero,
      filas: lineas.map((l) => l.fila),
      omitidos,
      motivos,
      articulosCreados,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
