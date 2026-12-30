import { NextResponse } from "next/server";
import { haySesion } from "@/lib/auth";
import {
  AVISO_RECEPCION,
  ESTADOS_OC_ASOCIABLES,
  ambienteDefontana,
  listarBodegas,
  buscarIngresoDuplicado,
  crearConsumoInterno,
  crearParteEntradaCostoDirecto,
  facturasDeProveedor,
  netoFacturaDeOC,
  problemasPorRecibir,
  repartirEnLineas,
  problemasRecepcion,
  recepcionOC,
  recepcionarOC,
} from "@/lib/defontana";
import { avisarAlSolicitante } from "@/lib/avisos";
import { soltarCandado, tomarCandado } from "@/lib/candado";
import { yaConsumido, yaRecepcionado } from "@/lib/marcas-inventario";
import {
  articulosSheetId,
  asegurarColumnas,
  batchWriteRanges,
  readRange,
} from "@/lib/google-sheets";

const PEDIDOS_SHEET = "Pedidos";

type Accion = "rec_ci" | "rec" | "ci" | "pe_cd";
const ACCIONES: Accion[] = ["rec_ci", "rec", "ci", "pe_cd"];

const str = (v: unknown) => (typeof v === "string" ? v.trim() : String(v ?? "").trim());

/**
 * Flujo de inventario en Defontana para artículos ya recibidos de un pedido;
 * deja los folios en la columna «Consumo interno».
 *
 * Body: { pedidoId, bodega, accion, oc, factura, lineas: [{ fila, cantidad, costoUnitario }] }
 *  - factura: N° de la factura con que se recepcionan los artículos. Obligatoria
 *    al recepcionar una OC (rec, rec_ci); opcional en ci y pe_cd. Queda en la glosa
 *    del consumo interno y en la marca de la planilla; en pe_cd además es el
 *    documento de referencia del parte.
 *  - rec_ci : recepciona la OC (total o parcial; genera el parte de entrada) y
 *             enseguida hace el consumo interno de lo recepcionado. Exige OC.
 *  - rec    : solo recepciona la OC (el material queda en stock). Exige OC.
 *  - ci     : consumo interno de stock existente; la OC es opcional y, si se
 *             indica, debe estar recepcionada.
 *  - pe_cd  : ingresa a bodega sin OC con un parte de entrada costo directo
 *             (el costo se escribe a mano por línea). A diferencia de rec*,
 *             este documento imputa el gasto directo a la cuenta de la
 *             categoría del artículo (no pasa por la cuenta de mercaderías
 *             como un PE normal) — por eso es un paso único, SIN consumo
 *             interno después: hacerlo duplicaría el gasto. Exige
 *             costoUnitario > 0 por línea.
 * Todo lo demás (código de artículo, centro) se lee de la planilla en el
 * servidor, no del cliente.
 */
export async function POST(request: Request) {
  if (!(await haySesion())) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  let body: {
    pedidoId?: unknown;
    bodega?: unknown;
    accion?: unknown;
    oc?: unknown;
    factura?: unknown;
    lineas?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }
  const pedidoId = str(body.pedidoId);
  const bodega = str(body.bodega);
  const accion = (body.accion ?? "ci") as Accion;
  if (!ACCIONES.includes(accion)) {
    return NextResponse.json({ error: "Acción inválida." }, { status: 400 });
  }
  // «Entra stock» por OC (rec*) o por ingreso directo sin OC (pe_cd); solo
  // "ci" consume stock que ya existía. pe_cd nunca lleva consumo interno
  // después: el documento ya imputa el gasto él solo (ver comentario arriba).
  const conRecepcionOC = accion === "rec_ci" || accion === "rec";
  const conEntradaDirecta = accion === "pe_cd";
  const conRecepcion = conRecepcionOC || conEntradaDirecta;
  const conConsumo = accion === "rec_ci" || accion === "ci";
  const ocTexto = str(body.oc);
  const ocNumero = ocTexto === "" ? undefined : Number(ocTexto);
  if (
    ocNumero !== undefined &&
    (!Number.isInteger(ocNumero) || ocNumero <= 0 || ocNumero > 99_999_999)
  ) {
    return NextResponse.json(
      { error: "El N° de OC debe ser un número entero." },
      { status: 400 }
    );
  }
  const facturaTexto = str(body.factura);
  const facturaNumero = facturaTexto === "" ? undefined : Number(facturaTexto);
  if (
    facturaNumero !== undefined &&
    (!Number.isInteger(facturaNumero) || facturaNumero <= 0 || facturaNumero > 2_147_483_647)
  ) {
    return NextResponse.json(
      { error: "El N° de factura debe ser un número entero." },
      { status: 400 }
    );
  }
  if ((conRecepcionOC || conEntradaDirecta) && facturaNumero === undefined) {
    return NextResponse.json(
      {
        error: conEntradaDirecta
          ? "El N° de factura es obligatorio en costo directo: los valores los define la factura del proveedor."
          : "Indica el N° de la factura con que se recepcionan los artículos.",
      },
      { status: 400 }
    );
  }
  if (ocNumero !== undefined && facturaNumero === undefined) {
    return NextResponse.json(
      { error: "Indica primero el N° de factura: la OC se elige a partir de la factura." },
      { status: 400 }
    );
  }
  if (conRecepcionOC && ocNumero === undefined) {
    return NextResponse.json(
      { error: "Indica el N° de OC que vas a recepcionar." },
      { status: 400 }
    );
  }
  const pedidas: { fila?: unknown; cantidad?: unknown; costoUnitario?: unknown }[] =
    Array.isArray(body.lineas) ? body.lineas : [];
  const lineas = pedidas.map((l) => ({
    fila: Number(l?.fila),
    cantidad: Number(l?.cantidad),
    costoUnitario: l?.costoUnitario === undefined ? undefined : Number(l.costoUnitario),
  }));
  if (!pedidoId || !bodega || lineas.length === 0 || lineas.length > 100) {
    return NextResponse.json({ error: "Datos inválidos." }, { status: 400 });
  }
  if (accion === "pe_cd") {
    // Un parte de entrada costo directo solo entra a «PROYECTOS CD».
    try {
      const bs = await listarBodegas();
      const cd = bs.find((b) => /proyectos\s*cd/i.test(b.nombre)) ?? bs.find((b) => /proyectos/i.test(b.nombre));
      if (!cd || cd.codigo !== bodega) {
        return NextResponse.json(
          { error: "El parte de entrada de costo directo solo puede ingresar a la bodega PROYECTOS CD." },
          { status: 400 }
        );
      }
    } catch {
      return NextResponse.json({ error: "No pude verificar la bodega en Defontana. Intenta de nuevo." }, { status: 502 });
    }
  }
  if (
    lineas.some(
      (l) =>
        !Number.isInteger(l.fila) ||
        l.fila < 2 ||
        !Number.isFinite(l.cantidad) ||
        l.cantidad <= 0
    ) ||
    new Set(lineas.map((l) => l.fila)).size !== lineas.length
  ) {
    return NextResponse.json({ error: "Líneas inválidas." }, { status: 400 });
  }
  if (
    conEntradaDirecta &&
    lineas.some((l) => !Number.isFinite(l.costoUnitario) || (l.costoUnitario as number) <= 0)
  ) {
    return NextResponse.json(
      { error: "Indica el costo unitario de cada artículo (mayor a 0)." },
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

    const detalle: {
      fila: number;
      cantidad: number;
      codigo: string;
      nombre: string;
      previo: string;
      /** Línea de servicio: se recepciona pero no entra a stock ni se consume. */
      servicio: boolean;
    }[] = [];
    for (const l of lineas) {
      const row = rows[l.fila - 2];
      if (!row || str(row[0]) !== pedidoId) {
        return NextResponse.json(
          { error: "El pedido cambió. Recarga la lista e inténtalo de nuevo." },
          { status: 409 }
        );
      }
      const nombre = str(row[12]);
      const recibida = Number(str(row[16]));
      if (!(recibida > 0)) {
        return NextResponse.json(
          { error: `«${nombre}» aún no tiene cantidad recibida.` },
          { status: 400 }
        );
      }
      const marca = str(row[17]);
      // Los topes descuentan lo ya recepcionado / consumido desde aquí: evita
      // duplicar con doble clic y permite hacerlo en partes.
      const porConsumir = recibida - yaConsumido(marca);
      const porRecepcionar = recibida - yaRecepcionado(marca);
      const tope = Math.min(
        conConsumo ? porConsumir : Infinity,
        conRecepcion ? porRecepcionar : Infinity
      );
      if (l.cantidad > tope) {
        return NextResponse.json(
          {
            error:
              tope <= 0
                ? `«${nombre}» ya está ${conRecepcion && porRecepcionar <= 0 ? "recepcionado" : "consumido"} por completo (${marca}).`
                : `«${nombre}»: solo quedan ${tope} disponibles (recibido ${recibida}).`,
          },
          { status: tope <= 0 ? 409 : 400 }
        );
      }
      detalle.push({
        ...l,
        codigo: str(row[11]),
        nombre,
        previo: marca,
        servicio: false,
      });
    }

    const cabecera = delPedido[0];
    const centro = str(cabecera[5]);
    const clasificador1 = str(cabecera[7]);
    const clasificador2 = str(cabecera[8]);
    // pe_cd también imputa directo al centro (es su propio "consumo"), por
    // eso lo exige igual que conConsumo.
    if ((conConsumo || conEntradaDirecta) && !centro) {
      return NextResponse.json(
        { error: "El pedido no tiene código de centro de negocio." },
        { status: 400 }
      );
    }

    // Lectura de la OC: para recepcionar (exige cantidades válidas) o para
    // exigir, en el consumo suelto, que ya esté recepcionada.
    const oc = ocNumero !== undefined ? await recepcionOC(ocNumero) : null;
    if (ocNumero !== undefined && !oc) {
      return NextResponse.json(
        { error: `La OC ${ocNumero} no existe en Defontana.` },
        { status: 400 }
      );
    }
    // Una OC solo puede estar asociada a un pedido; y un artículo ya asociado
    // a otra OC no se mueve a ésta desde aquí (se cambia con «Asociar OC»).
    if (oc) {
      const otro = rows.find(
        (r) => str(r[26]) === String(oc.numero) && str(r[0]) !== pedidoId
      );
      if (otro) {
        return NextResponse.json(
          {
            error: `La OC ${oc.numero} está asociada al pedido ${str(otro[0])}. Una OC solo puede asociarse a un pedido.`,
          },
          { status: 409 }
        );
      }
      if ((conRecepcionOC || conEntradaDirecta) && !ESTADOS_OC_ASOCIABLES.includes(oc.estadoTexto)) {
        return NextResponse.json(
          {
            error: `La OC ${oc.numero} está «${oc.estadoTexto}»: solo se recepciona con la OC en estado ${ESTADOS_OC_ASOCIABLES.join(" o ")}.`,
          },
          { status: 409 }
        );
      }
      const otraOC = detalle
        .map((d) => ({ d, asociada: str(rows[d.fila - 2]?.[26]) }))
        .filter((x) => x.asociada !== "" && x.asociada !== String(oc.numero));
      if (otraOC.length > 0) {
        return NextResponse.json(
          {
            error: `Asociados a otra OC: ${otraOC.map((x) => `«${x.d.nombre}» (OC ${x.asociada})`).join(", ")}. Elige esa OC o cambia la asociación.`,
          },
          { status: 409 }
        );
      }
    }
    // La factura tiene que ser del proveedor de la OC (no basta con que exista).
    // Si Defontana no responde para listarlas, no se bloquea: ya rigen los demás controles.
    if (oc && facturaNumero && (conRecepcionOC || conEntradaDirecta)) {
      const lista = await facturasDeProveedor(oc.proveedorRut).catch(() => null);
      if (lista && !lista.some((f) => f.numero === facturaNumero)) {
        return NextResponse.json(
          {
            error: `La factura ${facturaNumero} no figura entre las facturas de ${oc.proveedorNombre} (proveedor de la OC ${oc.numero}). Elígela de la lista; si es muy antigua o contabilidad aún no la ingresa, avisa a Adquisiciones.`,
          },
          { status: 409 }
        );
      }
    }
    const pedido = detalle.map((d) => ({
      codigo: d.codigo,
      nombre: d.nombre,
      cantidad: d.cantidad,
    }));
    if (oc && (conRecepcionOC || conEntradaDirecta)) {
      const problemas = problemasPorRecibir(oc, pedido);
      if (problemas.length > 0) {
        return NextResponse.json(
          { error: `OC ${oc.numero}: ${problemas.join("; ")}.` },
          { status: 409 }
        );
      }
      for (const d of detalle) {
        d.servicio = oc.lineas.find((x) => x.codigo === d.codigo)?.servicio === true;
      }
    } else if (oc && accion === "ci") {
      const problemas = problemasRecepcion(oc, pedido);
      if (problemas.length > 0) {
        return NextResponse.json(
          { error: `OC ${oc.numero}: ${problemas.join("; ")}. ${AVISO_RECEPCION}` },
          { status: 409 }
        );
      }
    }

    const hoy = new Date().toLocaleDateString("sv-SE", {
      timeZone: "America/Santiago",
    });
    // PE_CD: el gasto se imputa al día en que se entregó el pedido («Entregado
    // el», columna V; la más tardía de las líneas), no al día en que se registra.
    // Sin esa fecha, o si fuera futura, queda el día de hoy.
    const entregada = conEntradaDirecta
      ? detalle
          .map((d) => str(rows[d.fila - 2]?.[21]))
          .filter((f) => /^\d{4}-\d{2}-\d{2}$/.test(f))
          .sort()
          .pop()
      : undefined;
    const fecha = entregada && entregada <= hoy ? entregada : hoy;
    const glosa = [
      pedidoId,
      conEntradaDirecta && oc && facturaNumero ? `${oc.proveedorNombre} FAC-${facturaNumero}` : "",
      !(conEntradaDirecta && oc) && facturaNumero ? `Fact. ${facturaNumero}` : "",
      str(cabecera[15]),
    ]
      .filter(Boolean)
      .join(" - ")
      .slice(0, 200);
    const sufijoFactura = facturaNumero ? ` · FC-${facturaNumero}` : "";
    const anotaciones = new Map<number, string>(detalle.map((d) => [d.fila, d.previo]));
    const anotar = (
      filas: typeof detalle,
      marcaDe: (d: (typeof detalle)[number]) => string
    ) => {
      for (const d of filas) {
        anotaciones.set(
          d.fila,
          [anotaciones.get(d.fila), marcaDe(d)].filter(Boolean).join(" | ")
        );
      }
    };
    const escribir = async () => {
      // Si se usó una OC, los artículos quedan asociados a ella (columna AA).
      if (oc) await asegurarColumnas(sheetId, PEDIDOS_SHEET, 27);
      await batchWriteRanges(sheetId, [
        ...detalle.map((d) => ({
          range: `${PEDIDOS_SHEET}!R${d.fila}`,
          values: [[anotaciones.get(d.fila) ?? ""]],
        })),
        ...(oc
          ? detalle.map((d) => ({
              range: `${PEDIDOS_SHEET}!AA${d.fila}`,
              values: [[String(oc.numero)]],
            }))
          : []),
      ]);
    };

    let folioRecepcion: number | undefined;
    let partes: number[] = [];
    if (conRecepcionOC && oc) {
      const r = await recepcionarOC({
        oc,
        bodega,
        lineas: detalle.map((d) => ({ codigo: d.codigo, cantidad: d.cantidad })),
      });
      folioRecepcion = r.recepcion;
      partes = r.partes;
      const etiqueta = `REC-${r.recepcion}${partes.length ? `/PE-${partes.join("+")}` : ""}`;
      anotar(detalle, (d) => `${etiqueta} (${d.cantidad} · ${bodega}${sufijoFactura})`);
      // Se anota ya: si luego falla el consumo, la recepción queda registrada.
      try {
        await escribir();
      } catch {
        return NextResponse.json(
          {
            error: `La OC SÍ se recepcionó en Defontana (${etiqueta}) pero no se pudo anotar en la planilla. Anótalo a mano en «Consumo interno»; no la recepciones de nuevo.${conConsumo ? " El consumo interno NO se hizo." : ""}`,
            folio: r.recepcion,
          },
          { status: 500 }
        );
      }
    }

    let folioEntrada: number | undefined;
    if (conEntradaDirecta) {
      const costoPorFila = new Map(lineas.map((l) => [l.fila, l.costoUnitario as number]));
      const lineasPE = oc
        ? repartirEnLineas(oc, detalle).map((d) => ({
            articleId: d.codigo,
            cantidad: d.cantidad,
            costoUnitario: costoPorFila.get(d.fila) ?? 0,
            ocLinea: d.ocLinea,
          }))
        : detalle.map((d) => ({
            articleId: d.codigo,
            cantidad: d.cantidad,
            costoUnitario: costoPorFila.get(d.fila) ?? 0,
            ocLinea: undefined,
          }));
      const totalPE = lineasPE.reduce((a, l) => a + l.cantidad * l.costoUnitario, 0);

      // Controles de costo (aviso de César, 29-dic): el ingreso a costo directo
      // carga el gasto a la obra, así que no puede pasar si el monto no calza.
      // 1) El costo no puede superar el precio de la OC.
      const sobreOC = lineasPE.filter(
        (l) =>
          l.ocLinea &&
          l.ocLinea.pedida > 0 &&
          l.costoUnitario > (l.ocLinea.monto / l.ocLinea.pedida) * 1.01 + 0.5
      );
      if (sobreOC.length > 0) {
        return NextResponse.json(
          {
            error: `El costo supera el precio de la OC ${oc!.numero}: ${sobreOC
              .map((l) => `${l.articleId} (ingresas ${Math.round(l.costoUnitario)}, la OC dice ${Math.round(l.ocLinea!.monto / l.ocLinea!.pedida)})`)
              .join("; ")}. Revisa el costo unitario contra la factura.`,
          },
          { status: 409 }
        );
      }
      // 2) El total no puede superar el neto de la factura.
      if (oc && facturaNumero) {
        const f = await netoFacturaDeOC(oc.numero, facturaNumero);
        if (f && f.encontrada && totalPE > f.neto * 1.01 + 1) {
          return NextResponse.json(
            {
              error: `El total que ingresas (${Math.round(totalPE).toLocaleString("es-CL")}) supera el neto de la factura ${facturaNumero} (${Math.round(f.neto).toLocaleString("es-CL")}). Revisa cantidades y costos.`,
            },
            { status: 409 }
          );
        }
      }
      // 3) La misma compra no se ingresa dos veces (ni por otra vía).
      const dup = await buscarIngresoDuplicado(
        lineasPE.map((l) => ({ articleId: l.articleId, cantidad: l.cantidad })),
        totalPE
      );
      if (dup) {
        return NextResponse.json(
          {
            error: `Esta compra ya está ingresada: ${dup.tipo} ${dup.folio} (${dup.fecha}) con los mismos artículos, cantidades y monto. Si es otra compra, avisa a Adquisiciones.`,
          },
          { status: 409 }
        );
      }
      // 4) Doble clic / reintento: solo uno crea el documento.
      const claveCandado = `pecd:${pedidoId}:${facturaNumero}:${detalle.map((d) => d.fila).join(",")}`;
      if (!(await tomarCandado(claveCandado))) {
        return NextResponse.json(
          { error: "Este ingreso ya se está procesando. Espera unos segundos y recarga antes de reintentar." },
          { status: 409 }
        );
      }
      try {
        const r = await crearParteEntradaCostoDirecto({
          externalId: `${pedidoId}-${Date.now().toString(36)}`,
          fecha,
          glosa,
          bodega,
          // Con OC, el gasto va al centro de la OC (un pedido puede tener OC de
          // distintos centros); sin OC, al del pedido.
          centroNegocio: oc?.centroNegocio || centro,
          clasificador1,
          clasificador2,
          ...(oc
            ? { providerId: oc.proveedorRut, ocNumero: oc.numero, ocSerie: oc.serie ?? "" }
            : {}),
          facturaNumero,
          // Si el artículo está en varias líneas de la OC, cada tramo del parte
          // se liga a la línea que le corresponde.
          lineas: lineasPE.map((l) => ({
            articleId: l.articleId,
            cantidad: l.cantidad,
            costoUnitario: l.costoUnitario,
            ...(l.ocLinea ? { ocLinea: l.ocLinea.linea } : {}),
          })),
        });
        folioEntrada = r.folio;
      } catch (err) {
        await soltarCandado(claveCandado);
        const message = err instanceof Error ? err.message : "Error desconocido";
        return NextResponse.json({ error: message }, { status: 502 });
      }
      const etiqueta = `PECD-${folioEntrada}${oc ? `/OC-${oc.numero}` : ""}${facturaNumero ? `/FC-${facturaNumero}` : ""}`;
      anotar(detalle, (d) => `${etiqueta} (${d.cantidad} · ${bodega})`);
      // Se anota ya: si luego falla el consumo, el ingreso queda registrado.
      try {
        await escribir();
      } catch {
        return NextResponse.json(
          {
            error: `El parte de entrada SÍ se creó en Defontana (${etiqueta}) pero no se pudo anotar en la planilla. Anótalo a mano en «Consumo interno»; no lo registres de nuevo.${conConsumo ? " El consumo interno NO se hizo." : ""}`,
            folio: folioEntrada,
          },
          { status: 500 }
        );
      }
    }

    // Servicios: se recepcionan pero no tienen stock que consumir.
    const aConsumir = conConsumo ? detalle.filter((d) => !d.servicio) : [];
    const omitidos = conConsumo ? detalle.filter((d) => d.servicio) : [];
    let folioConsumo: number | undefined;
    if (aConsumir.length > 0) {
      try {
        const externalId = `${pedidoId}-${Date.now().toString(36)}`;
        // Recién recepcionada, el stock tarda unos segundos en reflejarse: se
        // reintenta mientras Defontana diga que no hay saldo.
        for (let intento = 0; ; intento++) {
          try {
            const { folio } = await crearConsumoInterno({
              externalId,
              fecha,
              glosa,
              bodega,
              centroNegocio: centro,
              clasificador1,
              clasificador2,
              ocNumero,
              lineas: aConsumir.map((d) => ({
                articleId: d.codigo,
                cantidad: d.cantidad,
              })),
            });
            folioConsumo = folio;
            break;
          } catch (e) {
            const sinSaldo = e instanceof Error && /saldo suficiente/i.test(e.message);
            if (!(conRecepcion && sinSaldo) || intento >= 7) throw e;
            await new Promise((r) => setTimeout(r, 1500));
          }
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : "Error desconocido";
        return NextResponse.json(
          {
            error: folioRecepcion
              ? `La OC SÍ se recepcionó (REC-${folioRecepcion}), pero el consumo interno falló: ${message} Recarga y hazlo con «Solo consumo interno»; no recepciones de nuevo.`
              : folioEntrada
                ? `El parte de entrada SÍ se creó (PECD-${folioEntrada}), pero el consumo interno falló: ${message} Recarga y hazlo con «Solo consumo interno»; no lo registres de nuevo.`
                : message,
            ...(folioRecepcion
              ? { folio: folioRecepcion }
              : folioEntrada
                ? { folio: folioEntrada }
                : {}),
          },
          { status: 502 }
        );
      }
      anotar(aConsumir, (d) => `CI-${folioConsumo} (${d.cantidad} · ${bodega}${sufijoFactura})`);
      // El documento ya existe en Defontana: si falla la planilla, el error
      // incluye el folio para no duplicarlo a ciegas.
      try {
        await escribir();
      } catch {
        return NextResponse.json(
          {
            error: `El consumo interno SÍ se creó en Defontana (folio CI-${folioConsumo}) pero no se pudo anotar en la planilla. Anótalo a mano en «Consumo interno»; no lo registres de nuevo.`,
            folio: folioConsumo,
          },
          { status: 500 }
        );
      }
    }

    // Correo a quien hizo el pedido con toda la trazabilidad (pedido, OC, factura, PE_CD).
    if (folioEntrada) {
      const docs = [
        { cantidad: "Pedido", nombre: pedidoId },
        ...(oc ? [{ cantidad: "OC", nombre: String(oc.numero) }] : []),
        ...(facturaNumero ? [{ cantidad: "Factura", nombre: String(facturaNumero) }] : []),
        { cantidad: "PE_CD", nombre: String(folioEntrada) },
      ];
      await avisarAlSolicitante(
        pedidoId,
        str(cabecera[3]),
        `ingresamos tu material con parte de entrada costo directo PE_CD ${folioEntrada}${oc ? ` (OC ${oc.numero})` : ""}${facturaNumero ? `, factura ${facturaNumero}` : ""}.`,
        undefined,
        {
          titulo: "Tu material ya está ingresado",
          introCorreo: "Ingresamos tu material con un parte de entrada costo directo. Estos son los documentos asociados:",
          correo: true,
          listas: [
            { titulo: "Documentos", tono: "ok", items: docs },
            {
              titulo: "Artículos ingresados",
              tono: "ok",
              items: detalle.map((d) => ({ cantidad: `${d.cantidad}`, nombre: d.nombre })),
            },
          ],
        }
      );
    }

    return NextResponse.json({
      ok: true,
      accion,
      folioRecepcion,
      partes,
      folioEntrada,
      folioConsumo,
      serviciosSinConsumo: omitidos.map((d) => d.nombre),
      ambiente: ambienteDefontana(),
      lineas: detalle.map((d) => ({
        fila: d.fila,
        consumoInterno: anotaciones.get(d.fila) ?? "",
      })),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
