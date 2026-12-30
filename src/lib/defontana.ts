/**
 * Cliente mínimo de la API de Defontana (solo lo que usa esta app: bodegas y
 * consumo interno).
 *
 * Variables de entorno:
 *  - DEFONTANA_TOKEN    : JWT de integración.
 *  - DEFONTANA_AMBIENTE : "pruebas" (por defecto, https://replapi.defontana.com)
 *                         o "produccion" (https://api.defontana.com). Producción
 *                         hay que pedirla explícitamente.
 */

import type { MonedaDeOC, MonedaOC } from "@/lib/monedas";
import { CLASIFICADORES_1, CLASIFICADORES_2, clasificadorOC } from "@/lib/clasificadores";
import type { PartidaDoc } from "@/lib/movimientos-contables";

export type Ambiente = "pruebas" | "produccion";

export function ambienteDefontana(): Ambiente {
  return process.env.DEFONTANA_AMBIENTE === "produccion" ? "produccion" : "pruebas";
}

function baseUrl(): string {
  return ambienteDefontana() === "produccion"
    ? "https://api.defontana.com"
    : "https://replapi.defontana.com";
}

async function llamar<T>(
  path: string,
  init?: { method: "POST"; body: unknown }
): Promise<T> {
  const token = process.env.DEFONTANA_TOKEN;
  if (!token) throw new Error("Falta la variable de entorno DEFONTANA_TOKEN.");
  let res: Response;
  try {
    res = await fetch(`${baseUrl()}${path}`, {
      method: init?.method ?? "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        ...(init ? { "Content-Type": "application/json" } : {}),
      },
      body: init ? JSON.stringify(init.body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(25_000),
    });
  } catch {
    throw new Error("No se pudo conectar con Defontana (sin respuesta). Reintenta.");
  }
  if (res.status === 401) {
    throw new Error("El token de Defontana venció o no es válido (401). Hay que renovarlo.");
  }
  const text = await res.text();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Defontana respondió HTTP ${res.status} con un formato inesperado.`);
  }
  if (!res.ok) {
    const d = data as {
      title?: string;
      errors?: Record<string, string[]>;
      exceptionMessage?: string | null;
    };
    const det = d.errors
      ? Object.values(d.errors).flat().join(" ")
      : (d.exceptionMessage || d.title || "");
    throw new Error(`Defontana respondió HTTP ${res.status}. ${det}`.trim());
  }
  return data as T;
}

export type Bodega = { codigo: string; nombre: string };

export async function listarBodegas(): Promise<Bodega[]> {
  const r = await llamar<{
    success: boolean;
    message?: string;
    storageList?: { code: string; description: string; active: string }[];
  }>("/api/Sale/GetStorages?itemsPerPage=100&pageNumber=1");
  if (!r.success) throw new Error(r.message || "No se pudieron leer las bodegas.");
  return (r.storageList ?? [])
    .filter((b) => b.active === "S")
    .map((b) => ({ codigo: b.code, nombre: b.description }));
}

const POR_PAGINA_STOCK = 250; // máximo que acepta GetStorageStock

type PaginaStock = {
  success: boolean;
  message?: string;
  totalItems?: number;
  productList?: { productID: string; stock: number }[];
};

function paginaStock(bodega: string, pagina: number) {
  return llamar<PaginaStock>(
    `/api/Sale/GetStorageStock?storageID=${encodeURIComponent(bodega)}&itemsPerPage=${POR_PAGINA_STOCK}&pageNumber=${pagina}`
  );
}

/**
 * Stock de los artículos pedidos en cada bodega activa:
 * { BC14: { AICA0081: 10, ... }, ... }. Un artículo que la bodega no lista
 * queda en 0. Recorre las páginas de cada bodega en paralelo.
 */
export async function stockPorBodega(
  codigos: string[]
): Promise<Record<string, Record<string, number>>> {
  const clave = `${ambienteDefontana()}:${[...codigos].sort().join(",")}`;
  const hit = cacheStock.get(clave);
  if (hit && Date.now() - hit.t < 60_000) return hit.v;
  const v = await calcularStock(codigos);
  cacheStock.set(clave, { t: Date.now(), v });
  if (cacheStock.size > 50) cacheStock.delete(cacheStock.keys().next().value!);
  return v;
}

// Caché corto: el stock es orientativo (Defontana lo valida al registrar) y
// recorrer las bodegas grandes tarda unos segundos.
const cacheStock = new Map<
  string,
  { t: number; v: Record<string, Record<string, number>> }
>();

async function calcularStock(
  codigos: string[]
): Promise<Record<string, Record<string, number>>> {
  const buscados = new Set(codigos);
  const bodegas = await listarBodegas();
  const resultado: Record<string, Record<string, number>> = {};
  await Promise.all(
    bodegas.map(async (b) => {
      const stock: Record<string, number> = Object.fromEntries(
        codigos.map((c) => [c, 0])
      );
      const recoger = (p: PaginaStock) => {
        if (!p.success) throw new Error(p.message || "No se pudo leer el stock.");
        for (const x of p.productList ?? []) {
          if (buscados.has(x.productID)) stock[x.productID] = Number(x.stock) || 0;
        }
      };
      const primera = await paginaStock(b.codigo, 1);
      recoger(primera);
      const paginas = Math.ceil((primera.totalItems ?? 0) / POR_PAGINA_STOCK);
      const resto = await Promise.all(
        Array.from({ length: Math.max(0, paginas - 1) }, (_, i) =>
          paginaStock(b.codigo, i + 2)
        )
      );
      resto.forEach(recoger);
      resultado[b.codigo] = stock;
    })
  );
  return resultado;
}

export type ConsumoInternoInput = {
  /** ID externo para ubicar el documento (folio del pedido + sufijo). */
  externalId: string;
  /** "YYYY-MM-DD" */
  fecha: string;
  glosa: string;
  bodega: string;
  centroNegocio: string;
  /** N° de la OC asociada (opcional); se manda como documento de referencia. */
  ocNumero?: number;
  /** Clasificador 1 y 2 del pedido ("05 INT - Instalaciones"); van a AREA_TRAB / AREA_NEG del comprobante. */
  clasificador1?: string;
  clasificador2?: string;
  lineas: { articleId: string; cantidad: number; comentario?: string }[];
};

/** Crea un documento de inventario CI (consumo interno). Devuelve el folio. */
export async function crearConsumoInterno(
  input: ConsumoInternoInput
): Promise<{ folio: number; tipo: string }> {
  // El CI es el que imputa el gasto al centro (ver PE), así que lleva también
  // los clasificadores, igual que el PE_CD; sin ellos AREA_TRAB / AREA_NEG
  // quedan vacíos en el comprobante contable.
  const c1 = codigoClasificador(input.clasificador1);
  const c2 = codigoClasificador(input.clasificador2);
  const analysis = {
    businessCenter: input.centroNegocio,
    ...(c1 ? { clasifier1: c1 } : {}),
    ...(c2 ? { clasifier2: c2 } : {}),
  };
  const r = await llamar<{
    number?: number;
    documentType?: string;
    success: boolean;
    message?: string | null;
    exceptionMessage?: string | null;
  }>("/api/Inventory/Insert", {
    method: "POST",
    body: {
      documentTypeId: "CI",
      fiscalYear: input.fecha.slice(0, 4),
      gloss: input.glosa,
      reasonId: "SALIDA",
      ...(input.ocNumero
        ? { referenceDocumentFolio: input.ocNumero, referenceDocumentType: "OC_ABA" }
        : {}),
      originStowageId: input.bodega,
      date: input.fecha,
      externalDocumentID: input.externalId,
      analysis,
      details: input.lineas.map((l) => ({
        articleId: l.articleId,
        count: l.cantidad,
        price: 0, // Defontana usa el costo vigente del artículo.
        comment: l.comentario ?? "",
        analysis,
      })),
    },
  });
  if (!r.success || !r.number) {
    throw new Error(
      r.exceptionMessage || r.message || "Defontana rechazó el consumo interno."
    );
  }
  return { folio: r.number, tipo: r.documentType ?? "CI" };
}

/**
 * Los clasificadores del pedido se guardan como "05 INT - Instalaciones"; el
 * código que usa Defontana en los comprobantes es "05 INT" (número y sigla:
 * `classifier1Id` de GetVoucher trae "05 INT", "09 CLI"…, verificado el
 * 2026-12-01). Mandar solo "05" se guarda en el documento de inventario pero no
 * calza con el maestro, y en Contabilidad AREA_TRAB / AREA_NEG quedan vacíos
 * (PE_CD 286 y 289). Mandar el texto completo, en cambio, hace fallar el
 * guardado del encabezado ("An error occurred while saving the entity
 * changes"): reproducido en `replapi` el 2026-11-13 con el pedido INT-34.
 */
export function codigoClasificador(valor: string | undefined): string {
  const t = (valor ?? "").trim().split(/\s+/);
  return /^\d+$/.test(t[0] ?? "") && /^[A-Za-z0-9]+$/.test(t[1] ?? "") ? `${t[0]} ${t[1]}` : (t[0] ?? "");
}

export type ParteEntradaCostoDirectoInput = {
  /** ID externo para ubicar el documento (folio del pedido + sufijo). */
  externalId: string;
  /** "YYYY-MM-DD" */
  fecha: string;
  glosa: string;
  /** Bodega de destino (donde queda el stock). */
  bodega: string;
  centroNegocio: string;
  /** Clasificador 1 y 2 del pedido/OC (campos de análisis del gasto en Defontana). */
  clasificador1?: string;
  clasificador2?: string;
  /** Proveedor de la OC de referencia (si la hay), en formato con puntos/guion. */
  providerId?: string;
  /** N° de OC de referencia (opcional): solo trazabilidad, NO la marca como recepcionada. */
  ocNumero?: number;
  /**
   * N° de la factura electrónica de compra (opcional). Si viene, es el
   * documento de referencia del parte (como al recepcionar en el ERP) y
   * reemplaza a la OC en esa referencia: el documento admite una sola.
   */
  facturaNumero?: number;
  /** Serie de la OC ("" si no tiene); va con `ocLinea` de cada línea. */
  ocSerie?: string;
  lineas: {
    articleId: string;
    cantidad: number;
    costoUnitario: number;
    comentario?: string;
    /** N° de línea de la OC: con él Defontana liga el parte a la OC. */
    ocLinea?: number;
  }[];
};

/**
 * Crea un documento de inventario PE_CD (Parte de Entrada Costo Directo):
 * ingresa mercadería a bodega sin una OC detrás, con el costo escrito a mano
 * en cada línea. Devuelve el folio.
 *
 * A diferencia de un PE normal (que sube la cuenta de Mercaderías, activo),
 * un PE_CD imputa el monto directo a la cuenta de gasto de la categoría del
 * artículo — verificado contra `GetAccountingDefinition` en `replapi` el
 * 2026-11-09 (comparando PE / PE_CD / CI). Por eso es un paso único, SIN
 * consumo interno después (ver nota en `src/app/api/pedidos/consumo-interno/route.ts`):
 * y por eso, a diferencia de `recepcionarOC`, aquí SÍ hay que mandar el
 * centro de negocio en `analysis` — nada más lo va a imputar.
 *
 * Probado en `replapi` el 2026-11-09 (folio PE_CD-89, artículo de prueba
 * ACAC0001 en BODEGACENTRAL): Defontana exige el campo `analysis` incluso
 * vacío — sin él responde 400 "Object reference not set to an instance of
 * an object" (NullReferenceException interna), igual que si faltara en
 * `crearConsumoInterno`.
 *
 * `providerId`/`ocNumero` son solo trazabilidad (se mandan como proveedor y
 * `referenceDocumentFolio`/`referenceDocumentType:"OC_ABA"`, igual que hace
 * `crearConsumoInterno`): verificado en `replapi` el 2026-11-11 que la API
 * pública de recepción de OC (`PurchaseOrder/InsertReceptionDocument`) SIEMPRE
 * genera un `PE` normal, nunca un `PE_CD`, sin importar la bodega de destino
 * (se probó contra la bodega "PROYECTOS CD" — código `PROYECTOS` — y generó
 * un PE). El selector "Parte de Entrada Costo Directo" que se ve en
 * `erp.defontana.com` al recepcionar una OC es una función interna del ERP
 * que la API de integración no expone: por eso un PE_CD solo se puede crear
 * por esta vía (`Inventory/Insert`), que NO actualiza el `receivedQuantity`
 * de la OC en Defontana (la OC seguirá viéndose pendiente ahí).
 *
 * `facturaNumero` se manda como referencia con tipo `FCA` (verificado en
 * `replapi` el 2026-11-13: Defontana lo guarda en `referenceDocumentType`/
 * `referenceDocumentFolio`; con `Cpra_FCA` responde error).
 *
 * `clasificador1`/`clasificador2` se mandan en `analysis` como `clasifier1`/
 * `clasifier2` (verificado en `replapi` el 2026-11-11, folio PE_CD-99:
 * Defontana los guarda tal cual a nivel cabecera y línea) — son los mismos
 * clasificadores de análisis de gasto que trae el pedido/la OC, igual que un
 * PE o CI reales.
 */
export async function crearParteEntradaCostoDirecto(
  input: ParteEntradaCostoDirectoInput
): Promise<{ folio: number; tipo: string }> {
  const c1 = codigoClasificador(input.clasificador1);
  const c2 = codigoClasificador(input.clasificador2);
  const analysis = {
    businessCenter: input.centroNegocio,
    ...(c1 ? { clasifier1: c1 } : {}),
    ...(c2 ? { clasifier2: c2 } : {}),
  };
  const r = await llamar<{
    number?: number;
    documentType?: string;
    success: boolean;
    message?: string | null;
    exceptionMessage?: string | null;
  }>("/api/Inventory/Insert", {
    method: "POST",
    body: {
      documentTypeId: "PE_CD",
      fiscalYear: input.fecha.slice(0, 4),
      gloss: input.glosa,
      destinationStowageId: input.bodega,
      date: input.fecha,
      externalDocumentID: input.externalId,
      ...(input.providerId ? { providerId: input.providerId } : {}),
      // Con OC, el parte referencia la OC (OC_ABA) con motivo COMPRA, igual que
      // el que genera el ERP al recepcionar; la factura solo va en la glosa.
      // Sin OC, la factura (FCA) es la referencia.
      ...(input.ocNumero
        ? {
            reasonId: "COMPRA",
            referenceDocumentFolio: input.ocNumero,
            referenceDocumentType: "OC_ABA",
          }
        : input.facturaNumero
          ? { referenceDocumentFolio: input.facturaNumero, referenceDocumentType: "FCA" }
          : {}),
      analysis,
      details: input.lineas.map((l) => ({
        articleId: l.articleId,
        count: l.cantidad,
        price: l.costoUnitario,
        comment: l.comentario ?? "",
        analysis,
        // `ocDetails` hace que Defontana cree la recepción de la OC y deje el
        // parte en sus documentos relacionados (como «Recepción (Nuevo)» del
        // ERP). Verificado en `replapi` el 2026-11-25 (OC 4751 → recepción
        // 3939 con PE_CD 222; actualiza `receivedQuantity`). Solo con OC
        // aprobada y sin él el parte queda suelto.
        ...(input.ocNumero && l.ocLinea
          ? { ocDetails: { number: input.ocNumero, serie: input.ocSerie ?? "", line: l.ocLinea } }
          : {}),
      })),
    },
  });
  if (!r.success || !r.number) {
    throw new Error(
      `${r.exceptionMessage || r.message || "Defontana rechazó el parte de entrada."} ` +
        `(centro ${input.centroNegocio}, clasificadores ${c1 || "-"}/${c2 || "-"}, bodega ${input.bodega})`
    );
  }
  return { folio: r.number, tipo: r.documentType ?? "PE_CD" };
}

/**
 * RUT con puntos y guion (77.949.210-9). PurchaseOrder/Get lo entrega sin
 * puntos, pero la recepción solo reconoce al proveedor con el formato de las
 * listas.
 */
export function formatearRut(rut: string): string {
  const limpio = rut.replace(/[.\s]/g, "").toUpperCase();
  const m = limpio.match(/^(\d+)-?([\dK])$/);
  if (!m) return rut;
  return `${m[1].replace(/\B(?=(\d{3})+(?!\d))/g, ".")}-${m[2]}`;
}

export type LineaOC = {
  /** N° de línea dentro de la OC (lo exige la recepción). */
  linea: number;
  codigo: string;
  pedida: number;
  recibida: number;
  /** Monto neto de la línea completa (ya con descuento). */
  monto: number;
  servicio: boolean;
  usaLotes: boolean;
};

export type OrdenCompra = {
  numero: number;
  /** receiptState de Defontana: P pendiente, I parcial, C completa. */
  estado: string;
  serie: string;
  proveedorRut: string;
  proveedorNombre: string;
  /** "YYYY-MM-DD" */
  fecha: string;
  /** Estado como lo muestra Defontana en el listado: Aprobado, Parcialmente Recepcionado… */
  estadoTexto: string;
  /** Campo personalizado «Código Pedido» de la OC, si Defontana lo trae. */
  codigoPedido: string;
  /** Código del centro de negocio de la OC (vacío si la OC no lo trae). */
  centroNegocio: string;
  /** Nombre del centro de la OC, p. ej. «SST - Eco Origen». */
  centroNombre: string;
  lineas: LineaOC[];
};

/** Estados de OC a los que se puede asociar un pedido (regla de Adquisiciones). */
export const ESTADOS_OC_ASOCIABLES = ["Aprobado", "Parcialmente Recepcionado"];

/**
 * Estado en texto a partir de los códigos de PurchaseOrder/Get (verificado en
 * `replapi` el 2026-11-23 contra el estado del listado): Ingresado = aprobación
 * pendiente (approveState PC); Anulado = emissionState N; Cerrado = emissionState
 * C (billingState NO sirve: una OC facturada y aún sin recepcionar trae C y sigue
 * «Aprobado», p. ej. la 4753; verificado contra producción el 2026-11-24); si no, según lo recepcionado (receiptState P / I / C).
 */
export function estadoTextoOC(o: {
  approveState?: string;
  receiptState?: string;
  billingState?: string;
  emissionState?: string;
}): string {
  if (o.emissionState === "N") return "Anulado";
  // PC = pendiente. Aprobada puede venir como AC o AF (la 4875 y la 4877 traen AF
  // y Defontana las muestra «Aprobado»; verificado en producción el 2026-12-16).
  if (o.approveState !== "AC" && o.approveState !== "AF") return "Ingresado";
  if (o.emissionState === "C") return "Cerrado";
  if (o.receiptState === "C") return "Completamente Recepcionado";
  if (o.receiptState === "I") return "Parcialmente Recepcionado";
  return "Aprobado";
}

/**
 * Lee una OC de Defontana con proveedor y cuánto se ha recepcionado de cada
 * línea (la recepción genera el parte de entrada que sube el stock). Devuelve
 * null si la OC no existe.
 */
export async function recepcionOC(numero: number): Promise<OrdenCompra | null> {
  try {
    const r = await llamar<{
      success: boolean;
      purchaseOrderData?: {
        receiptState?: string;
        approveState?: string;
        billingState?: string;
        emissionState?: string;
        emissionDate?: string;
        customFields?: { name?: string; value?: string }[] | null;
        series?: string | null;
        businessCenterData?: { businessCenterId?: string; name?: string } | null;
        providerInfo?: { legalCode?: string; name?: string };
        purchaseOrderDetail?: {
          line: number;
          productId: string;
          quantity: number;
          receivedQuantity: number;
          amount: number;
          product?: { isService?: boolean; usesLotes?: boolean } | null;
        }[];
      } | null;
    }>(`/api/PurchaseOrder/Get?Number=${numero}`);
    const o = r.purchaseOrderData;
    if (!r.success || !o) return null;
    return {
      numero,
      estado: o.receiptState ?? "",
      serie: o.series ?? "",
      proveedorRut: formatearRut(o.providerInfo?.legalCode ?? ""),
      proveedorNombre: o.providerInfo?.name ?? "",
      fecha: (o.emissionDate ?? "").slice(0, 10),
      estadoTexto: estadoTextoOC(o),
      codigoPedido:
        (o.customFields ?? [])
          .find((c) => /^c[oó]digo\s*pedido$/i.test((c.name ?? "").trim()))
          ?.value?.trim() ?? "",
      centroNegocio: o.businessCenterData?.businessCenterId?.trim() ?? "",
      centroNombre: o.businessCenterData?.name?.trim() ?? "",
      lineas: (o.purchaseOrderDetail ?? []).map((d) => ({
        linea: d.line,
        codigo: d.productId,
        pedida: Number(d.quantity) || 0,
        recibida: Number(d.receivedQuantity) || 0,
        monto: Number(d.amount) || 0,
        servicio: d.product?.isService === true,
        usaLotes: d.product?.usesLotes === true,
      })),
    };
  } catch (e) {
    if (e instanceof Error && /no existe/i.test(e.message)) return null;
    throw e;
  }
}

/**
 * Motivos por los que no se puede consumir contra la OC: el artículo no está
 * en la OC o aún no se recepcionó (sin parte de entrada no hay stock).
 */
export function problemasRecepcion(
  oc: { lineas: LineaOC[] },
  pedido: { codigo: string; nombre: string; cantidad: number }[]
): string[] {
  const out: string[] = [];
  for (const p of pedido) {
    const lineas = oc.lineas.filter((l) => l.codigo === p.codigo);
    if (lineas.length === 0) {
      out.push(`«${p.nombre}» no está en la OC`);
      continue;
    }
    const recibida = lineas.reduce((a, l) => a + l.recibida, 0);
    if (recibida <= 0) out.push(`«${p.nombre}» aún no está recepcionado en la OC`);
    else if (recibida < p.cantidad)
      out.push(`«${p.nombre}»: la OC tiene recepcionado ${recibida} y pides ${p.cantidad}`);
  }
  return out;
}

export const AVISO_RECEPCION =
  "Recepciona la OC desde aquí (opción «Recepcionar OC») o en Defontana, y vuelve a intentarlo.";

/**
 * Problemas para recepcionar estas cantidades contra la OC: el artículo debe
 * estar en la OC, ser entero, caber en lo pendiente y no usar lotes. Un mismo
 * artículo puede estar en varias líneas de la OC: se suma lo pendiente de todas.
 */
export function problemasPorRecibir(
  oc: { lineas: LineaOC[] },
  pedido: { codigo: string; nombre: string; cantidad: number }[]
): string[] {
  const out: string[] = [];
  const pedidoPorCodigo = new Map<string, { nombre: string; cantidad: number }>();
  for (const p of pedido) {
    const previo = pedidoPorCodigo.get(p.codigo);
    pedidoPorCodigo.set(p.codigo, {
      nombre: p.nombre,
      cantidad: (previo?.cantidad ?? 0) + p.cantidad,
    });
  }
  for (const [codigo, p] of pedidoPorCodigo) {
    const lineas = oc.lineas.filter((x) => x.codigo === codigo);
    if (lineas.length === 0) {
      out.push(`«${p.nombre}» no está en la OC`);
    } else if (lineas.some((l) => l.usaLotes)) {
      out.push(`«${p.nombre}» usa lotes: recepciónalo en Defontana`);
    } else if (pedido.some((x) => x.codigo === codigo && !Number.isInteger(x.cantidad))) {
      out.push(`«${p.nombre}»: Defontana solo recepciona cantidades enteras`);
    } else {
      const pendiente = lineas.reduce((a, l) => a + (l.pedida - l.recibida), 0);
      if (p.cantidad > pendiente) {
        out.push(`«${p.nombre}»: en la OC quedan ${pendiente} por recibir y pides ${p.cantidad}`);
      }
    }
  }
  return out;
}

/**
 * Asigna cada cantidad a línea(s) de la OC con pendiente. Si el artículo está
 * en varias líneas, usa primero la línea donde cabe entera (la más justa) y, si
 * no hay ninguna, la reparte entre varias. Supone que `problemasPorRecibir` ya
 * validó que lo pedido cabe en lo pendiente.
 */
export function repartirEnLineas<T extends { codigo: string; cantidad: number }>(
  oc: { lineas: LineaOC[] },
  items: T[]
): (T & { ocLinea: LineaOC })[] {
  const pendiente = new Map<number, number>(
    oc.lineas.map((l) => [l.linea, l.pedida - l.recibida])
  );
  const out: (T & { ocLinea: LineaOC })[] = [];
  for (const it of items) {
    const lineas = oc.lineas.filter((l) => l.codigo === it.codigo);
    if (lineas.length === 0) throw new Error(`«${it.codigo}» no está en la OC.`);
    let resto = it.cantidad;
    const entera = lineas
      .filter((l) => (pendiente.get(l.linea) ?? 0) >= resto)
      .sort((a, b) => (pendiente.get(a.linea)! - pendiente.get(b.linea)!))[0];
    const orden = entera ? [entera] : lineas;
    for (const l of orden) {
      if (resto <= 0) break;
      const usa = Math.min(resto, pendiente.get(l.linea) ?? 0);
      if (usa <= 0) continue;
      pendiente.set(l.linea, (pendiente.get(l.linea) ?? 0) - usa);
      out.push({ ...it, cantidad: usa, ocLinea: l });
      resto -= usa;
    }
    if (resto > 0) {
      // No debería pasar tras validar; se deja en la primera línea para que
      // Defontana rechace con su propio mensaje.
      out.push({ ...it, cantidad: resto, ocLinea: lineas[0] });
    }
  }
  return out;
}

export type RecepcionInput = {
  oc: OrdenCompra;
  bodega: string;
  lineas: { codigo: string; cantidad: number }[];
};

/**
 * Recepciona (total o parcialmente) una OC: Defontana crea el documento de
 * recepción y el parte de entrada ligado a la OC, con el proveedor y el costo
 * de la OC. Devuelve el N° de recepción y los folios de los PE generados.
 */
export async function recepcionarOC(
  input: RecepcionInput
): Promise<{ recepcion: number; partes: number[] }> {
  const { oc } = input;
  for (const l of input.lineas) {
    if (!oc.lineas.some((x) => x.codigo === l.codigo)) {
      throw new Error(`«${l.codigo}» no está en la OC ${oc.numero}.`);
    }
  }
  // Una línea de la recepción por línea de la OC (el artículo puede repetirse).
  const porLinea = new Map<number, { d: LineaOC; cantidad: number }>();
  for (const p of repartirEnLineas(oc, input.lineas)) {
    const previo = porLinea.get(p.ocLinea.linea);
    porLinea.set(p.ocLinea.linea, {
      d: p.ocLinea,
      cantidad: (previo?.cantidad ?? 0) + p.cantidad,
    });
  }
  const detail = [...porLinea.values()].map(({ d, cantidad }) => ({
    line: d.linea,
    productId: d.codigo,
    quantity: cantidad,
    // Costo de la OC proporcional a lo que se recibe.
    total: Math.round((d.monto / d.pedida) * cantidad * 100) / 100,
    isService: d.servicio,
  }));
  const r = await llamar<{
    number?: string | number | null;
    success: boolean;
    message?: string | null;
    exceptionMessage?: string | null;
  }>("/api/PurchaseOrder/InsertReceptionDocument", {
    method: "POST",
    body: {
      providerId: oc.proveedorRut,
      purchaseOrderNumber: oc.numero,
      // Defontana rechaza la OC si la serie va nula: debe ser "" cuando no hay.
      series: oc.serie ?? "",
      storageCode: input.bodega,
      detail,
    },
  });
  const recepcion = Number(r.number);
  if (!r.success || !recepcion) {
    throw new Error(
      r.exceptionMessage || r.message || "Defontana rechazó la recepción de la OC."
    );
  }
  // El PE lo genera Defontana con un pequeño retraso: se espera a que aparezca
  // para dejar el folio anotado (informativo; la recepción ya está hecha).
  let partes: number[] = [];
  for (let intento = 0; intento < 6 && partes.length === 0; intento++) {
    if (intento > 0) await new Promise((r) => setTimeout(r, 700));
    try {
      const d = await llamar<{
        receptionDocumentList?: {
          receptionDocumentNumber: number;
          inventoryDocumentList?: { numberDocInv: string; docTypeInv: string }[];
        }[];
      }>(`/api/PurchaseOrder/GetReceptionDocuments?Number=${oc.numero}`);
      partes = (d.receptionDocumentList ?? [])
        .filter((x) => x.receptionDocumentNumber === recepcion)
        .flatMap((x) => x.inventoryDocumentList ?? [])
        .filter((x) => x.docTypeInv === "PE")
        .map((x) => Number(x.numberDocInv))
        .filter(Boolean);
    } catch {
      break;
    }
    // Una OC solo de servicios no genera PE: no se espera de más.
    if (detail.every((x) => x.isService)) break;
  }
  return { recepcion, partes };
}

export type DetalleOC = {
  numero: number;
  /** Clasificadores de la OC ("02 PST - Correctivos"); "" si no los tiene. */
  clasificador1: string;
  clasificador2: string;
  estado: string;
  proveedor: string;
  rut: string;
  /** "YYYY-MM-DD" */
  fecha: string;
  centro: string;
  comentario: string;
  /** Solo si la OC se emitió en dólares o UF; los montos de abajo siempre van en pesos. */
  moneda?: MonedaDeOC;
  neto: number;
  /** IVA y total con IVA de la OC (PurchaseOrder/Get: taxes y amountTotal). */
  iva: number;
  total: number;
  lineas: {
    linea: number;
    codigo: string;
    descripcion: string;
    pedida: number;
    recibida: number;
    precio: number;
    monto: number;
    comentario: string;
  }[];
  /** Recepciones de la OC y los documentos de inventario que generaron (PurchaseOrder/GetReceptionDocuments). */
  recepciones: {
    recepcion: number;
    /** Código del tipo: PE, PE_CD, CI… */
    tipo: string;
    tipoNombre: string;
    numero: string;
    bodega: string;
    anio: string;
    comprobante: string;
    /** Comprobante contable del documento de inventario (para abrirlo en pantalla). */
    voucherType: string;
    voucherNumber: string;
    /** "YYYY-MM-DD" del documento de inventario ("" si no se pudo leer). */
    fecha: string;
    /** Suma de cantidad × precio de sus líneas; null si no se pudo leer. */
    monto: number | null;
  }[];
  /** Facturas y notas de crédito ligadas a la OC (Purchase/GetPurchaseDocumentsByOrder). */
  documentos: {
    tipo: string;
    numero: string;
    proveedor: string;
    /** Total con IVA. */
    total: number;
    /** Neto (afecto + exento) e IVA, de Purchase/Get; null si no se pudo leer. */
    neto: number | null;
    iva: number | null;
    fecha: string;
    /** RUT del proveedor, para ubicar el comprobante contable de la factura. */
    rutProveedor: string;
  }[];
};

type DocDeOC = {
  documentType?: string;
  documentNumber?: number | string;
  provider?: string;
  providerName?: string;
  total?: number | string;
  emissionDate?: string;
  entryDate?: string;
};

/** OC que menciona cada NC ("" si ninguna), para no releer el detalle en cada consulta. */
const cacheOCdeNC = new Map<string, { oc: string; ts: number }>();

/**
 * La OC de una nota de crédito: manda la del comentario («OC-4858 …») y, si no la
 * nombra, el campo «Orden de Compra». El campo puede venir mal digitado (la NCC
 * 83711 de DIMACO decía 4888 y era de la 4858).
 */
async function ocDeNotaCredito(rut: string, tipo: string, numero: string): Promise<string> {
  const clave = `${rut}|${tipo}|${numero}`;
  const hit = cacheOCdeNC.get(clave);
  if (hit && Date.now() - hit.ts < 600_000) return hit.oc;
  const g = await llamar<{
    data?: { comment?: string | null; customFields?: { name?: string; value?: string }[] | null } | null;
  }>(
    `/api/Purchase/Get?Provider=${encodeURIComponent(rut)}&DocumentType=${encodeURIComponent(tipo)}&Number=${encodeURIComponent(numero)}`
  );
  const campo = g.data?.customFields?.find((c) => /orden de compra/i.test(c.name ?? ""))?.value ?? "";
  const oc =
    /\bOC[\s\-:#N°º.]*(\d{3,6})\b/i.exec(g.data?.comment ?? "")?.[1] ?? /\d{3,6}/.exec(campo)?.[0] ?? "";
  cacheOCdeNC.set(clave, { oc, ts: Date.now() });
  return oc;
}

/**
 * Facturas y notas de crédito de una OC. GetPurchaseDocumentsByOrder no trae las NC
 * que se ingresaron sin enlazar a la OC, así que se buscan aparte: NC (SII 61) del
 * mismo proveedor, registradas desde la primera factura, que nombren la OC.
 * `completo` es false si esa búsqueda falló (quedan solo los documentos enlazados).
 */
async function documentosDeOC(numeroOC: number): Promise<{ documents: DocDeOC[]; completo: boolean }> {
  const d = await llamar<{ documents?: DocDeOC[] }>(
    `/api/Purchase/GetPurchaseDocumentsByOrder?PurchaseOrderNumber=${numeroOC}`
  );
  const documents = d.documents ?? [];
  const rut = documents[0]?.provider ?? "";
  const desde = documents
    .map((x) => (x.emissionDate ?? "").slice(0, 10))
    .filter((f) => /^\d{4}-\d{2}-\d{2}$/.test(f))
    .sort()[0];
  if (!rut || !desde) return { documents, completo: true };

  const limpio = (n: unknown) => String(n ?? "").replace(/\.0$/, "").trim();
  const yaEstan = new Set(documents.map((x) => `${x.documentType}|${limpio(x.documentNumber)}`));
  try {
    const hasta = new Date().toISOString().slice(0, 10);
    for (let pagina = 0; pagina < 20; pagina++) {
      const r = await llamar<{
        data?: {
          recordsTotal?: number;
          data?: {
            providerId?: string;
            providerName?: string;
            documentTypeId?: string;
            documentNumber?: number | string;
            documentTotal?: number | string;
            documentEmissionDate?: string;
          }[];
        };
      }>(
        `/api/Purchase/List?StartDate=${desde}T00:00:00.000Z&FinishDate=${hasta}T23:59:59.000Z&ItemsPerPage=100&Page=${pagina}&SiiDocumentCode=61`
      );
      const filas = r.data?.data ?? [];
      for (const f of filas) {
        const tipo = f.documentTypeId ?? "";
        const numero = limpio(f.documentNumber);
        if (f.providerId !== rut || !tipo || yaEstan.has(`${tipo}|${numero}`)) continue;
        if ((await ocDeNotaCredito(rut, tipo, numero)) !== String(numeroOC)) continue;
        yaEstan.add(`${tipo}|${numero}`);
        documents.push({
          documentType: tipo,
          documentNumber: numero,
          provider: rut,
          providerName: f.providerName,
          // Purchase/List entrega el total como texto ("$ 1,955").
          total: Number(String(f.documentTotal ?? "").replace(/[^\d]/g, "")) || 0,
          emissionDate: f.documentEmissionDate,
        });
      }
      if (filas.length === 0 || (pagina + 1) * 100 >= (r.data?.recordsTotal ?? 0)) break;
    }
  } catch {
    return { documents, completo: false };
  }
  return { documents, completo: true };
}

/**
 * Datos completos de una OC para mostrarlos en pantalla: cabecera, líneas con
 * lo recepcionado y los documentos de compra relacionados. Null si no existe.
 */
export async function detalleOC(numero: number): Promise<DetalleOC | null> {
  type Bruto = {
    success: boolean;
    purchaseOrderData?: {
      receiptState?: string;
      approveState?: string;
      billingState?: string;
      emissionState?: string;
      emissionDate?: string;
      comment?: string | null;
      customFields?: { name?: string; value?: string }[] | null;
      amountBeforeTaxes?: number;
      amoutExempt?: number;
      taxes?: number;
      amountTotal?: number;
      businessCenterData?: { name?: string } | null;
      providerInfo?: { legalCode?: string; name?: string };
      exchangeRate?: number;
      entryCurrencyData?: { id?: string } | null;
      amountBeforeTaxesInputCurrency?: number;
      amoutExemptInputCurrency?: number;
      amountTotalInputCurrency?: number;
      purchaseOrderDetail?: {
        line: number;
        productId: string;
        quantity: number;
        receivedQuantity: number;
        price?: number;
        amount?: number;
        comment?: string | null;
        product?: { description?: string } | null;
      }[];
    } | null;
  };
  let r: Bruto;
  try {
    r = await llamar<Bruto>(`/api/PurchaseOrder/Get?Number=${numero}`);
  } catch (e) {
    if (e instanceof Error && /no existe/i.test(e.message)) return null;
    throw e;
  }
  const o = r.purchaseOrderData;
  if (!r.success || !o) return null;

  // Los documentos relacionados son un extra: si falla, se muestra el resto.
  let documentos: DetalleOC["documentos"] = [];
  try {
    const d = await documentosDeOC(numero);
    // El listado solo trae el total (con IVA): el neto y el IVA salen de
    // Purchase/Get (amountBeforeTaxes + amountExempt, y taxes[].value),
    // verificado en producción con la FCA 1956727 (119.952 + 22.791 = 142.743).
    documentos = await Promise.all(
      (d.documents ?? []).slice(0, 10).map(async (x) => {
        let neto: number | null = null;
        let iva: number | null = null;
        try {
          const g = await llamar<{
            data?: {
              amountBeforeTaxes?: number;
              amountExempt?: number;
              taxes?: { value?: number }[] | null;
            };
            amountBeforeTaxes?: number;
            amountExempt?: number;
            taxes?: { value?: number }[] | null;
          }>(
            `/api/Purchase/Get?Provider=${encodeURIComponent(x.provider ?? "")}&DocumentType=${encodeURIComponent(x.documentType ?? "")}&Number=${encodeURIComponent(String(x.documentNumber ?? ""))}`
          );
          const b = g.data ?? g;
          if (typeof b.amountBeforeTaxes === "number") {
            neto = b.amountBeforeTaxes + (Number(b.amountExempt) || 0);
            iva = (b.taxes ?? []).reduce((a, t) => a + (Number(t.value) || 0), 0);
          }
        } catch {
          // sin desglose: se muestra solo el total
        }
        return {
          tipo: x.documentType ?? "",
          numero: String(x.documentNumber ?? "").replace(/\.0$/, ""),
          proveedor: x.providerName ?? "",
          total: Number(x.total) || 0,
          neto,
          iva,
          fecha: (x.emissionDate ?? x.entryDate ?? "").slice(0, 10),
          rutProveedor: x.provider ?? "",
        };
      })
    );
  } catch {
    // sin documentos
  }

  // Recepciones (y su parte de entrada): también un extra que puede fallar.
  const NOMBRES_DOC_INV: Record<string, string> = {
    PE: "Parte de entrada",
    PE_CD: "Parte de entrada costo directo",
    CI: "Consumo interno",
  };
  let recepciones: DetalleOC["recepciones"] = [];
  try {
    const d = await llamar<{
      receptionDocumentList?: {
        receptionDocumentNumber: number;
        inventoryDocumentList?: {
          numberDocInv?: string;
          docTypeInv?: string;
          storageID?: string;
          fiscalYear?: string;
          voucherType?: string;
          voucherNumber?: string;
        }[];
      }[];
    }>(`/api/PurchaseOrder/GetReceptionDocuments?Number=${numero}`);
    recepciones = (d.receptionDocumentList ?? []).flatMap((rc) =>
      (rc.inventoryDocumentList ?? []).map((x) => ({
        recepcion: rc.receptionDocumentNumber,
        tipo: x.docTypeInv ?? "",
        tipoNombre: NOMBRES_DOC_INV[x.docTypeInv ?? ""] ?? (x.docTypeInv ?? ""),
        numero: x.numberDocInv ?? "",
        bodega: x.storageID ?? "",
        anio: x.fiscalYear ?? "",
        comprobante: x.voucherType ? `${x.voucherType} ${x.voucherNumber ?? ""}`.trim() : "",
        voucherType: x.voucherType ?? "",
        voucherNumber: x.voucherNumber ?? "",
        fecha: "",
        monto: null as number | null,
      }))
    );
    // La lista de recepciones no trae fecha ni monto: salen de Inventory/GetDocument
    // (date y details[].count × price, verificado en replapi con PE_CD 273 y PE 2053).
    await Promise.all(
      recepciones.slice(0, 12).map(async (r) => {
        if (!r.tipo || !r.numero || !r.anio) return;
        try {
          const g = await llamar<{
            stockLoadOutputData?: {
              date?: string;
              destinationStowageId?: string | null;
              details?: { count?: number; price?: number }[];
            } | null;
          }>(
            `/api/Inventory/GetDocument?DocumentTypeId=${encodeURIComponent(r.tipo)}&Folio=${encodeURIComponent(r.numero)}&FiscalYear=${encodeURIComponent(r.anio)}`
          );
          const s = g.stockLoadOutputData;
          if (!s) return;
          // La recepción guarda la bodega con que se creó y no se actualiza si el
          // documento se mueve después: manda la del documento de inventario.
          if (s.destinationStowageId) r.bodega = s.destinationStowageId;
          r.fecha = (s.date ?? "").slice(0, 10);
          r.monto = Math.round(
            (s.details ?? []).reduce((a, d) => a + (Number(d.count) || 0) * (Number(d.price) || 0), 0)
          );
        } catch {
          // sin fecha ni monto: se muestra el resto
        }
      })
    );
  } catch {
    // sin recepciones
  }

  const clasificadorDe = (nombre: RegExp, lista: readonly string[]) => {
    const v = (o.customFields ?? []).find((c) => nombre.test((c.name ?? "").trim()))?.value?.trim() ?? "";
    if (!v) return "";
    const clave = v.replace(/\s+/g, "").toUpperCase();
    return lista.find((x) => clasificadorOC(x).toUpperCase() === clave) ?? v;
  };

  const extranjera = !!o.entryCurrencyData?.id && o.entryCurrencyData.id !== "PESO";
  return {
    numero,
    clasificador1: clasificadorDe(/^clasificador\s*1$/i, CLASIFICADORES_1),
    clasificador2: clasificadorDe(/^clasificador\s*2$/i, CLASIFICADORES_2),
    estado: estadoTextoOC(o),
    ...(extranjera
      ? {
          moneda: {
            codigo: o.entryCurrencyData!.id!,
            tipoCambio: Number(o.exchangeRate) || 0,
            neto: (Number(o.amountBeforeTaxesInputCurrency) || 0) + (Number(o.amoutExemptInputCurrency) || 0),
            total: Number(o.amountTotalInputCurrency) || 0,
          },
        }
      : {}),
    proveedor: o.providerInfo?.name ?? "",
    rut: formatearRut(o.providerInfo?.legalCode ?? ""),
    fecha: (o.emissionDate ?? "").slice(0, 10),
    centro: o.businessCenterData?.name?.trim() ?? "",
    comentario: o.comment?.trim() ?? "",
    neto: (Number(o.amountBeforeTaxes) || 0) + (Number(o.amoutExempt) || 0),
    iva: Number(o.taxes) || 0,
    total:
      Number(o.amountTotal) ||
      (Number(o.amountBeforeTaxes) || 0) + (Number(o.amoutExempt) || 0) + (Number(o.taxes) || 0),
    lineas: (o.purchaseOrderDetail ?? []).map((d) => ({
      linea: d.line,
      codigo: d.productId,
      descripcion: d.product?.description?.trim() ?? "",
      pedida: Number(d.quantity) || 0,
      recibida: Number(d.receivedQuantity) || 0,
      // En dólares o UF, `price` puede venir en la moneda de origen (OC creadas por API):
      // el monto de la línea siempre está en pesos.
      precio: extranjera && Number(d.quantity) > 0 ? (Number(d.amount) || 0) / Number(d.quantity) : Number(d.price) || 0,
      monto: Number(d.amount) || 0,
      comentario: d.comment?.trim() ?? "",
    })),
    recepciones,
    documentos,
  };
}

export type ComprobanteContable = {
  tipo: string;
  numero: string;
  /** "YYYY-MM-DD" */
  fecha: string;
  comentario: string;
  /** Centro de negocio y clasificadores de las líneas ("" si ninguna los trae). */
  centro: string;
  clasificador1: string;
  clasificador2: string;
  lineas: {
    linea: number;
    cuenta: string;
    nombre: string;
    debe: number;
    haber: number;
    glosa: string;
    /** Ficha de la línea (RUT) y el documento que referencia; "" si no tiene. */
    rut: string;
    proveedor: string;
    tipoDoc: string;
    numeroDoc: string;
    /** "YYYY-MM-DD" */
    vence: string;
  }[];
  totalDebe: number;
  totalHaber: number;
};

let planCuentas: { en: number; nombres: Map<string, string> } | null = null;

/** Nombre de cada cuenta contable (GetAccountPlan, árbol aplanado); se guarda 1 hora. */
async function nombresDeCuentas(): Promise<Map<string, string>> {
  if (planCuentas && Date.now() - planCuentas.en < 3_600_000) return planCuentas.nombres;
  type Nodo = { code?: string; description?: string; childs?: Nodo[] | null };
  const nombres = new Map<string, string>();
  try {
    const r = await llamar<{ items?: Nodo[] }>("/api/Accounting/GetAccountPlan");
    const recorrer = (ns: Nodo[] | null | undefined) => {
      for (const n of ns ?? []) {
        if (n.code) nombres.set(n.code, (n.description ?? "").trim());
        recorrer(n.childs);
      }
    };
    recorrer(r.items);
    planCuentas = { en: Date.now(), nombres };
  } catch {
    // sin nombres: se muestra solo el código de la cuenta
  }
  return nombres;
}

const nombresPorRut = new Map<string, string>();

/**
 * Nombre del proveedor de un RUT. El comprobante solo trae el RUT (`fileId`), así
 * que se toma de sus OC de los últimos 2 años; "" si no tiene ninguna.
 */
async function nombreDeProveedor(rut: string): Promise<string> {
  const guardado = nombresPorRut.get(rut);
  if (guardado) return guardado;
  const hoy = new Date();
  const desde = new Date(hoy.getTime() - 730 * 864e5).toISOString().slice(0, 10);
  try {
    const r = await llamar<{ data?: { providerName?: string; providerLegalCode?: string }[] }>(
      `/api/PurchaseOrder/List?FromDate=${desde}&ToDate=${hoy.toISOString().slice(0, 10)}&ItemsPerPage=1&Page=0&Status=0&ProviderNameOrLegalCode=${encodeURIComponent(rut.replace(/\./g, ""))}`
    );
    const o = r.data?.[0];
    const nombre = o?.providerLegalCode === rut ? (o.providerName ?? "").trim() : "";
    if (nombre) nombresPorRut.set(rut, nombre);
    return nombre;
  } catch {
    return "";
  }
}

/** Comprobante contable (solo lectura): cabecera y líneas con el nombre de cada cuenta. */
export async function comprobanteContable(
  tipo: string,
  numero: number,
  anio: number
): Promise<ComprobanteContable | null> {
  const [v, cuentas] = await Promise.all([
    llamar<{
      success?: boolean;
      header?: { voucherType?: string; number?: number; date?: string; comment?: string | null } | null;
      detail?: (LineaVoucher & { detailLine: number })[] | null;
    }>(
      `/api/Accounting/GetVoucher?VoucherType=${encodeURIComponent(tipo)}&Number=${numero}&FiscalYear=${anio}&Isopening=false`
    ),
    nombresDeCuentas(),
  ]);
  if (!v.header) return null;
  const ruts = [...new Set((v.detail ?? []).map((d) => (d.fileId ?? "").trim()).filter(Boolean))];
  const proveedores = new Map(
    await Promise.all(ruts.map(async (rut) => [rut, await nombreDeProveedor(rut)] as const))
  );
  const lineas = (v.detail ?? []).map((d) => ({
    linea: d.detailLine,
    cuenta: d.accountCode ?? "",
    nombre: cuentas.get(d.accountCode ?? "") ?? "",
    debe: Number(d.debit) || 0,
    haber: Number(d.credit) || 0,
    glosa: (d.comment ?? "").trim(),
    rut: (d.fileId ?? "").trim(),
    proveedor: proveedores.get((d.fileId ?? "").trim()) ?? "",
    tipoDoc: (d.documentType ?? "").trim(),
    numeroDoc: limpioNum(d.documentNumber) === "0" ? "" : limpioNum(d.documentNumber),
    vence: venceDe(d.documentExpirationDate),
  }));
  // El centro y los clasificadores viven en las líneas (no en la cabecera): se toma el primero que venga.
  const primero = (f: (d: LineaVoucher) => string | null | undefined) =>
    (v.detail ?? []).map((d) => (f(d) ?? "").trim()).find(Boolean) ?? "";
  const codCentro = primero((d) => d.bussinessCenterId);
  const conNombre = (cod: string, lista: string[]) =>
    cod ? (lista.find((x) => x.split(" - ")[0].replace(/\s+/g, " ") === cod.replace(/\s+/g, " ")) ?? cod) : "";
  return {
    tipo: v.header.voucherType ?? tipo,
    numero: String(v.header.number ?? numero),
    fecha: (v.header.date ?? "").slice(0, 10),
    comentario: (v.header.comment ?? "").trim(),
    // Solo el código: el nombre lo agrega la ruta (centros.ts usa Google Sheets, solo servidor).
    centro: codCentro,
    clasificador1: conNombre(primero((d) => d.classifier1Id), CLASIFICADORES_1),
    clasificador2: conNombre(primero((d) => d.classifier2Id), CLASIFICADORES_2),
    lineas,
    totalDebe: lineas.reduce((a, l) => a + l.debe, 0),
    totalHaber: lineas.reduce((a, l) => a + l.haber, 0),
  };
}

/**
 * Comprobante contable de una factura de compra. Purchase/Get no lo trae: sale
 * de Purchase/List del día de emisión (voucherTypeId, voucherNumber, fiscalYear;
 * verificado en replapi con la FCA 1871104 → Cpra_FCA 261100348).
 */
export async function comprobanteDeFactura(
  rutProveedor: string,
  numeroDoc: string,
  fecha: string,
  tipoDoc = ""
): Promise<{ tipo: string; numero: number; anio: number } | null> {
  const dia = fecha.slice(0, 10);
  // FCA, FCE, NCC…: un proveedor puede repetir el número entre una factura y una nota de crédito.
  const mismoTipo = (t?: string | null) => !tipoDoc || !t || t.trim().toUpperCase() === tipoDoc.trim().toUpperCase();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) return null;
  const limpio = (s: string) => s.replace(/\.0$/, "").trim();
  const rutNorm = (s: string) => s.replace(/[.\s]/g, "").replace(/^0+/, "").toLowerCase();
  const buscado = rutNorm(rutProveedor);
  const base = new Date(`${dia}T00:00:00Z`).getTime();
  const iso = (dias: number) => new Date(base + dias * 864e5).toISOString().slice(0, 10);
  // Purchase/List filtra por la fecha en que se registró la factura, que puede ser
  // posterior (o raramente anterior) a la de emisión: se parte por el día de
  // emisión y se amplía la ventana hasta encontrarla.
  const ventanas: [number, number][] = [[0, 0], [1, 7], [-3, -1], [8, 30], [31, 75]];
  let listadoCaido = false;
  for (const [desde, hasta] of ventanas) {
    if (listadoCaido) break;
    for (let pagina = 0; pagina < 12; pagina++) {
      const l = await llamar<{
        data?: {
          data?: {
            providerLegalCode?: string;
            providerId?: string;
            documentNumber?: string | number;
            documentTypeId?: string;
            voucherTypeId?: string;
            voucherNumber?: number | string;
            fiscalYear?: string | number;
          }[];
          recordsTotal?: number;
          error?: string | null;
        } | null;
      }>(
        `/api/Purchase/List?StartDate=${iso(desde)}T00:00:00.000Z&FinishDate=${iso(hasta)}T23:59:59.000Z&ItemsPerPage=100&Page=${pagina}&SiiDocumentCode=0`
      );
      if (l.data?.error) {
        // Defontana responde success pero con el servicio de facturación caído:
        // el listado viene vacío sin que la factura deje de existir.
        listadoCaido = true;
        break;
      }
      const filas = l.data?.data ?? [];
      const m = filas.find(
        (f) =>
          limpio(String(f.documentNumber ?? "")) === limpio(numeroDoc) &&
          mismoTipo(f.documentTypeId) &&
          (rutNorm(f.providerLegalCode ?? "") === buscado || rutNorm(f.providerId ?? "") === buscado)
      );
      if (m?.voucherTypeId && Number(m.voucherNumber)) {
        return { tipo: m.voucherTypeId, numero: Number(m.voucherNumber), anio: Number(m.fiscalYear) || Number(dia.slice(0, 4)) };
      }
      if (filas.length === 0 || (pagina + 1) * 100 >= (l.data?.recordsTotal ?? filas.length)) break;
    }
  }
  return comprobanteDeFacturaPorContabilidad(rutProveedor, numeroDoc, dia, tipoDoc);
}

/**
 * Respaldo cuando Purchase/List no sirve (su servicio de facturación electrónica
 * cae a ratos): se recorren los comprobantes de compra (Cpra_*) desde la emisión
 * y se busca el que tiene una línea del proveedor con ese N° de documento.
 */
async function comprobanteDeFacturaPorContabilidad(
  rut: string,
  numeroDoc: string,
  dia: string,
  tipoDoc = ""
): Promise<{ tipo: string; numero: number; anio: number } | null> {
  const inicio = Date.now();
  const numero = numeroDoc.replace(/\.0$/, "").trim();
  const base = new Date(`${dia}T12:00:00Z`).getTime();
  const iso = (d: number) => new Date(base + d * 864e5).toISOString().slice(0, 10);
  const lista: { voucherType: string; number: number; fiscalYear: number }[] = [];
  for (let p = 0; p < 12; p += 4) {
    const paginas = await Promise.all(
      [0, 1, 2, 3].map((k) =>
        llamar<{ items?: { voucherType?: string; number?: number; fiscalYear?: number }[] }>(
          `/api/Accounting/GetVoucherList?FromDate=${iso(-3)}&ToDate=${iso(14)}&ItemsPerPage=100&Page=${p + k}`
        ).catch(() => ({ items: [] }))
      )
    );
    let ultima = false;
    for (const r of paginas) {
      const it = r.items ?? [];
      for (const v of it) {
        if (v.voucherType?.startsWith("Cpra_") && v.number) {
          lista.push({ voucherType: v.voucherType, number: v.number, fiscalYear: Number(v.fiscalYear) });
        }
      }
      if (it.length < 100) ultima = true;
    }
    if (ultima) break;
  }
  for (let i = 0; i < lista.length; i += 12) {
    if (Date.now() - inicio > 45_000) break;
    const lote = await Promise.all(
      lista.slice(i, i + 12).map((v) =>
        llamar<VoucherCrudo>(
          `/api/Accounting/GetVoucher?VoucherType=${encodeURIComponent(v.voucherType)}&Number=${v.number}&FiscalYear=${v.fiscalYear}&Isopening=false`
        ).catch(() => null)
      )
    );
    for (let k = 0; k < lote.length; k++) {
      const propias = (lote[k]?.detail ?? []).filter((l) => esDoc(l, rut, numero));
      if (propias.length === 0) continue;
      // Mismo proveedor y número pero otro tipo (factura vs. nota de crédito): se descarta;
      // si la línea no trae tipo, se acepta.
      const t = tipoDoc.trim().toUpperCase();
      if (t && !propias.some((l) => !(l.documentType ?? "").trim() || (l.documentType ?? "").trim().toUpperCase() === t)) continue;
      const v = lista[i + k];
      return { tipo: v.voucherType, numero: v.number, anio: v.fiscalYear || Number(dia.slice(0, 4)) };
    }
  }
  return null;
}

type LineaVoucher = {
  detailLine?: number;
  accountCode?: string;
  debit?: number;
  credit?: number;
  comment?: string | null;
  fileId?: string | null;
  documentType?: string | null;
  documentSeries?: string | null;
  documentNumber?: number | string | null;
  documentExpirationDate?: string | null;
  bussinessCenterId?: string | null;
  classifier1Id?: string | null;
  classifier2Id?: string | null;
};
type VoucherCrudo = {
  header?: {
    voucherType?: string;
    number?: number;
    fiscalYear?: number;
    date?: string;
    comment?: string | null;
    entryUser?: string | null;
  } | null;
  detail?: LineaVoucher[] | null;
};

export type PagoFactura = {
  comprobante: { tipo: string; numero: number; anio: number; fecha: string; glosa: string; usuario: string };
  /** Monto de esta factura que cancela el comprobante. */
  aplicado: number;
  /** Medios con los que se pagó: tipo y número de documento (p. ej. cuota de tarjeta), vencimiento y monto. */
  medios: { cuenta: string; cuentaNombre: string; tipoDoc: string; serie: string; numero: string; vence: string; monto: number }[];
  /** Otros documentos que el mismo comprobante también cancela (el pago puede agrupar varias facturas). */
  otrosDocumentos: number;
  /**
   * true si los medios son los de esta factura (las líneas de haber que siguen a su línea
   * de proveedor suman lo que se le aplicó); false si el comprobante agrupa varias y se
   * muestran todos sus medios.
   */
  mediosDeEstaFactura: boolean;
};

export type DetalleFacturaOC = {
  tipo: string;
  numero: string;
  proveedor: string;
  rut: string;
  /** "YYYY-MM-DD" */
  emision: string;
  total: number;
  /** Saldo contable por pagar; null si no se pudo leer. */
  saldo: number | null;
  condicionPago: string;
  /** Vencimiento(s) de la factura: uno por cuota, según su comprobante de compra. */
  vencimientos: { fecha: string; monto: number }[];
  pagos: PagoFactura[];
  /** false si la búsqueda de pagos se cortó por tiempo (puede faltar alguno). */
  busquedaCompleta: boolean;
};

const limpioNum = (s: unknown) => String(s ?? "").replace(/\.0$/, "").trim();
const montoDe = (s: unknown) => Math.abs(Number(String(s ?? "").replace(/[^\d.-]/g, "")) || 0);
const venceDe = (s?: string | null) => {
  const d = (s ?? "").slice(0, 10);
  return d.startsWith("1900") ? "" : d;
};
const esDoc = (l: LineaVoucher, rut: string, numero: string) =>
  (l.fileId ?? "") === rut && limpioNum(l.documentNumber) === numero;

const cacheDetalleFactura = new Map<string, { datos: DetalleFacturaOC; ts: number }>();

/**
 * Comprobantes de pago de una factura: los que tienen una línea de proveedor al debe
 * que referencia la factura (tipo, número y RUT). Sus demás líneas (haber) traen el
 * medio de pago con tipo, número y vencimiento del documento. Se recorren los
 * comprobantes desde la emisión (sin los de compra ni inventario) hasta cubrir lo pagado.
 */
async function pagosDeFactura(
  rut: string,
  numero: string,
  desde: string,
  pagado: number
): Promise<{ pagos: PagoFactura[]; completa: boolean }> {
  const inicio = Date.now();
  const hoy = new Date().toISOString().slice(0, 10);
  // Un pago (p. ej. con tarjeta) puede estar fechado antes que la factura: se parte 7 días antes.
  const ini = new Date(new Date(`${desde}T12:00:00Z`).getTime() - 7 * 864e5).toISOString().slice(0, 10);
  // Tipos que nunca cancelan una factura de proveedor (compras, inventario, ventas, sueldos…).
  const AJENOS = /^(Cpra_|INV_|Vta_|INGRESO|SUELDOS|EGRESOSUELDO|PROVISION|PAGO_IVA|LEYES_SOCIALES|DISTRIBUCION|INVERSION|TUU|FV$)/;
  const lista: { voucherType: string; number: number; fiscalYear: number }[] = [];
  for (let p = 0; p < 20; p += 5) {
    const paginas = await Promise.all(
      [0, 1, 2, 3, 4].map((k) =>
        llamar<{ items?: { voucherType?: string; number?: number; fiscalYear?: number }[] }>(
          `/api/Accounting/GetVoucherList?FromDate=${ini}&ToDate=${hoy}&ItemsPerPage=100&Page=${p + k}`
        ).catch(() => ({ items: [] }))
      )
    );
    let ultima = false;
    for (const r of paginas) {
      const it = r.items ?? [];
      for (const v of it) {
        if (v.voucherType && v.number && !AJENOS.test(v.voucherType)) {
          lista.push({ voucherType: v.voucherType, number: v.number, fiscalYear: Number(v.fiscalYear) });
        }
      }
      if (it.length < 100) ultima = true;
    }
    if (ultima) break;
  }
  const cuentas = await nombresDeCuentas();
  const pagos: PagoFactura[] = [];
  let aplicadoTotal = 0;
  let completa = true;
  for (let i = 0; i < lista.length && aplicadoTotal < pagado - 1; i += 12) {
    if (Date.now() - inicio > 40_000) {
      completa = false;
      break;
    }
    const lote = await Promise.all(
      lista.slice(i, i + 12).map((v) =>
        llamar<VoucherCrudo>(
          `/api/Accounting/GetVoucher?VoucherType=${encodeURIComponent(v.voucherType)}&Number=${v.number}&FiscalYear=${v.fiscalYear}&Isopening=false`
        ).catch(() => null)
      )
    );
    for (const g of lote) {
      const det = [...(g?.detail ?? [])].sort((a, b) => (a.detailLine ?? 0) - (b.detailLine ?? 0));
      const propias = det.filter((l) => esDoc(l, rut, numero) && (Number(l.debit) || 0) > 0);
      if (!g?.header || propias.length === 0) continue;
      const aplicado = propias.reduce((a, l) => a + (Number(l.debit) || 0), 0);
      aplicadoTotal += aplicado;
      // Cada línea de proveedor va seguida de las líneas de haber con las que se pagó.
      const siguientes: LineaVoucher[] = [];
      det.forEach((l, k) => {
        if (!propias.includes(l)) return;
        for (let j = k + 1; j < det.length && (Number(det[j].debit) || 0) === 0; j++) {
          if ((Number(det[j].credit) || 0) > 0) siguientes.push(det[j]);
        }
      });
      // Las líneas con documento son las cuotas; una línea suelta (p. ej. $2 de redondeo) no cuenta.
      const cuotas = siguientes.filter((l) => (l.documentType ?? "").trim() !== "");
      const delPar = cuotas.length > 0 ? cuotas : siguientes;
      const exacto = Math.abs(delPar.reduce((a, l) => a + (Number(l.credit) || 0), 0) - aplicado) <= 1;
      const medios = exacto
        ? delPar
        : det.filter((l) => (Number(l.credit) || 0) > 0 && !esDoc(l, rut, numero));
      pagos.push({
        comprobante: {
          tipo: g.header.voucherType ?? "",
          numero: Number(g.header.number) || 0,
          anio: Number(g.header.fiscalYear) || 0,
          fecha: (g.header.date ?? "").slice(0, 10),
          glosa: (g.header.comment ?? "").trim(),
          usuario: (g.header.entryUser ?? "").trim(),
        },
        aplicado,
        mediosDeEstaFactura: exacto,
        medios: medios.map((l) => ({
            cuenta: l.accountCode ?? "",
            cuentaNombre: cuentas.get(l.accountCode ?? "") ?? "",
            tipoDoc: (l.documentType ?? "").trim(),
            serie: (l.documentSeries ?? "").trim(),
            numero: limpioNum(l.documentNumber) === "0" ? "" : limpioNum(l.documentNumber),
            vence: venceDe(l.documentExpirationDate),
            monto: Number(l.credit) || 0,
          })),
        otrosDocumentos: det.filter(
          (l) => (Number(l.debit) || 0) > 0 && (l.fileId ?? "") !== "" && !esDoc(l, rut, numero)
        ).length,
      });
    }
  }
  pagos.sort((a, b) => a.comprobante.fecha.localeCompare(b.comprobante.fecha));
  return { pagos, completa };
}

/**
 * Detalle de cada factura de una OC para el chip de pago: tipo, número, vencimientos
 * (cuotas), saldo y los pagos registrados con su medio, número y vencimiento.
 * Solo lectura; se recuerda 10 minutos.
 */
export async function detalleFacturasOC(numeroOC: number): Promise<DetalleFacturaOC[]> {
  const d = await llamar<{
    documents?: {
      documentType?: string;
      documentNumber?: number | string;
      provider?: string;
      providerName?: string;
      total?: number | string;
      emissionDate?: string;
    }[];
  }>(`/api/Purchase/GetPurchaseDocumentsByOrder?PurchaseOrderNumber=${numeroOC}`);
  const facturas = (d.documents ?? []).filter((x) => !/^NC|nota de cr/i.test(x.documentType ?? "")).slice(0, 5);
  return Promise.all(
    facturas.map(async (x): Promise<DetalleFacturaOC> => {
      const rut = x.provider ?? "";
      const numero = limpioNum(x.documentNumber);
      const clave = `${rut}|${x.documentType}|${numero}`;
      const hit = cacheDetalleFactura.get(clave);
      if (hit && Date.now() - hit.ts < 600_000) return hit.datos;
      const dia = (x.emissionDate ?? "").slice(0, 10);

      // Fila de Purchase/List del día de emisión: saldo, total y comprobante de compra.
      let fila: {
        documentTotal?: string | number;
        accoutingBalance?: number | string;
        voucherTypeId?: string;
        voucherNumber?: number | string;
        fiscalYear?: string | number;
      } | null = null;
      for (let pagina = 0; pagina < 5 && /^\d{4}-\d{2}-\d{2}$/.test(dia); pagina++) {
        // Sin esta fila no hay saldo: si la consulta falla, se intenta una vez más.
        const pedir = () => llamar<{
          data?: {
            data?: {
              providerLegalCode?: string;
              providerId?: string;
              documentNumber?: string | number;
              documentTotal?: string | number;
              accoutingBalance?: number | string;
              voucherTypeId?: string;
              voucherNumber?: number | string;
              fiscalYear?: string | number;
            }[];
            recordsTotal?: number;
          } | null;
        }>(
          `/api/Purchase/List?StartDate=${dia}T00:00:00.000Z&FinishDate=${dia}T23:59:59.000Z&ItemsPerPage=100&Page=${pagina}&SiiDocumentCode=0`
        );
        const l = await pedir().catch(pedir).catch(() => null);
        const filas = l?.data?.data ?? [];
        fila =
          filas.find(
            (f) =>
              limpioNum(f.documentNumber) === numero && (f.providerLegalCode === rut || f.providerId === rut)
          ) ?? null;
        if (fila || (pagina + 1) * 100 >= (l?.data?.recordsTotal ?? filas.length)) break;
      }

      const [compra, comprobante] = await Promise.all([
        llamar<{
          data?: { paymentCondition?: { name?: string | null } | null; documentDueDate?: string | null };
          paymentCondition?: { name?: string | null } | null;
          documentDueDate?: string | null;
        }>(
          `/api/Purchase/Get?Provider=${encodeURIComponent(rut)}&DocumentType=${encodeURIComponent(x.documentType ?? "")}&Number=${encodeURIComponent(numero)}`
        ).catch(() => null),
        fila?.voucherTypeId && Number(fila.voucherNumber)
          ? llamar<VoucherCrudo>(
              `/api/Accounting/GetVoucher?VoucherType=${encodeURIComponent(fila.voucherTypeId)}&Number=${Number(fila.voucherNumber)}&FiscalYear=${Number(fila.fiscalYear) || dia.slice(0, 4)}&Isopening=false`
            ).catch(() => null)
          : Promise.resolve(null),
      ]);
      const c = compra?.data ?? compra ?? {};
      const vencimientos = (comprobante?.detail ?? [])
        .filter((l) => esDoc(l, rut, numero) && (Number(l.credit) || 0) > 0)
        .map((l) => ({ fecha: venceDe(l.documentExpirationDate), monto: Number(l.credit) || 0 }))
        .sort((a, b) => a.fecha.localeCompare(b.fecha));
      if (vencimientos.length === 0 && c.documentDueDate) {
        vencimientos.push({ fecha: venceDe(c.documentDueDate), monto: montoDe(fila?.documentTotal ?? x.total) });
      }
      const total = montoDe(fila?.documentTotal) || montoDe(x.total);
      const saldo = fila ? Math.abs(Number(fila.accoutingBalance) || 0) : null;

      let pagos: PagoFactura[] = [];
      let busquedaCompleta = true;
      if (saldo !== null && total - saldo > 1 && /^\d{4}-\d{2}-\d{2}$/.test(dia)) {
        try {
          const r = await pagosDeFactura(rut, numero, dia, total - saldo);
          pagos = r.pagos;
          busquedaCompleta = r.completa;
        } catch {
          busquedaCompleta = false;
        }
      }
      const datos: DetalleFacturaOC = {
        tipo: x.documentType ?? "",
        numero,
        proveedor: x.providerName ?? "",
        rut,
        emision: dia,
        total,
        saldo,
        condicionPago: (c.paymentCondition?.name ?? "").trim(),
        vencimientos,
        pagos,
        busquedaCompleta,
      };
      // Un resultado sin saldo es una consulta fallida: no se recuerda.
      if (busquedaCompleta && saldo !== null) cacheDetalleFactura.set(clave, { datos, ts: Date.now() });
      return datos;
    })
  );
}

export type OCListada = {
  numero: number;
  proveedor: string;
  rut: string;
  /** "YYYY-MM-DD" */
  fecha: string;
  estado: string;
  total: string;
};

/**
 * OC de un proveedor (por nombre o RUT) de los últimos 12 meses, de la más
 * reciente a la más antigua. `PurchaseOrder/List` filtra por
 * `ProviderNameOrLegalCode` (verificado en `replapi` el 2026-11-23).
 */
export async function buscarOCsDeProveedor(texto: string): Promise<OCListada[]> {
  const hoy = new Date();
  const desde = new Date(hoy.getTime() - 365 * 864e5);
  const ymd = (d: Date) => d.toISOString().slice(0, 10);
  const out: OCListada[] = [];
  for (let pagina = 0; pagina < 4; pagina++) {
    const r = await llamar<{
      success: boolean;
      message?: string | null;
      totalItems?: number;
      data?: {
        number: number;
        providerName: string;
        providerLegalCode: string;
        emissionDate: string;
        status: string;
        totalLocalCurrency: string;
      }[];
    }>(
      `/api/PurchaseOrder/List?FromDate=${ymd(desde)}&ToDate=${ymd(hoy)}&ItemsPerPage=100&Page=${pagina}&Status=0&ProviderNameOrLegalCode=${encodeURIComponent(texto)}`
    );
    if (!r.success) throw new Error(r.message || "No se pudieron leer las OC.");
    for (const o of r.data ?? []) {
      out.push({
        numero: o.number,
        proveedor: o.providerName,
        rut: o.providerLegalCode,
        fecha: (o.emissionDate ?? "").slice(0, 10),
        estado: o.status,
        total: o.totalLocalCurrency,
      });
    }
    if ((r.data?.length ?? 0) < 100) break;
  }
  return out.sort((a, b) => b.numero - a.numero);
}

export type OCIngresada = {
  numero: number;
  proveedor: string;
  /** "YYYY-MM-DD" */
  fecha: string;
  centro: string;
  comentario: string;
};

/**
 * OC en estado «Ingresado» (pendientes de aprobación) emitidas en los últimos
 * `dias` días, de todas las áreas. `PurchaseOrder/List` no filtra por ese estado
 * con un código verificado, así que se lee el período completo y se filtra el texto.
 */
export async function ocsIngresadas(dias = 90): Promise<OCIngresada[]> {
  const ymd = (d: Date) => d.toISOString().slice(0, 10);
  const hoy = new Date();
  const desde = new Date(hoy.getTime() - dias * 86_400_000);
  const out: OCIngresada[] = [];
  for (let pagina = 0; pagina < 30; pagina++) {
    const r = await llamar<{
      success: boolean;
      message?: string | null;
      data?: {
        number: number;
        providerName: string;
        emissionDate: string;
        status: string;
        businessCenterId?: string | null;
        comment?: string | null;
      }[];
    }>(
      `/api/PurchaseOrder/List?FromDate=${ymd(desde)}&ToDate=${ymd(hoy)}&ItemsPerPage=100&Page=${pagina}&Status=0`
    );
    if (!r.success) throw new Error(r.message || "No se pudieron leer las OC.");
    for (const o of r.data ?? []) {
      if ((o.status ?? "").trim() !== "Ingresado") continue;
      out.push({
        numero: o.number,
        proveedor: o.providerName ?? "",
        fecha: (o.emissionDate ?? "").slice(0, 10),
        centro: (o.businessCenterId ?? "").trim(),
        comentario: (o.comment ?? "").trim(),
      });
    }
    if ((r.data?.length ?? 0) < 100) break;
  }
  return out.sort((a, b) => b.numero - a.numero);
}

export type OCEmitida = {
  numero: number;
  /** "YYYY-MM-DD" */
  fecha: string;
  estado: string;
  proveedor: string;
  centro: string;
  total: number;
};

/**
 * Todas las OC emitidas entre dos fechas ("YYYY-MM-DD"), de cualquier estado y
 * área (solo lectura, PurchaseOrder/List). Alimenta el KPI de OC creadas y anuladas.
 */
export async function ocsEmitidas(desde: string, hasta: string): Promise<OCEmitida[]> {
  const out: OCEmitida[] = [];
  for (let pagina = 0; pagina < 60; pagina++) {
    const r = await llamar<{
      success: boolean;
      message?: string | null;
      data?: {
        number: number;
        providerName?: string | null;
        emissionDate?: string | null;
        status?: string | null;
        businessCenterId?: string | null;
        totalLocalCurrency?: number | string | null;
      }[];
    }>(`/api/PurchaseOrder/List?FromDate=${desde}&ToDate=${hasta}&ItemsPerPage=100&Page=${pagina}&Status=0`);
    if (!r.success) throw new Error(r.message || "No se pudieron leer las OC.");
    for (const o of r.data ?? []) {
      out.push({
        numero: o.number,
        fecha: (o.emissionDate ?? "").slice(0, 10),
        estado: (o.status ?? "").trim(),
        proveedor: (o.providerName ?? "").trim(),
        centro: (o.businessCenterId ?? "").trim(),
        // La lista entrega el total como texto con formato («$160,776»).
        total: Number(String(o.totalLocalCurrency ?? "").replace(/[$,\s]/g, "")) || 0,
      });
    }
    if ((r.data?.length ?? 0) < 100) break;
  }
  // Defontana a veces repite una OC en dos páginas.
  return [...new Map(out.map((o) => [o.numero, o])).values()].sort((a, b) => b.numero - a.numero);
}

export type CondicionPago = { codigo: string; nombre: string };

/**
 * Condiciones del catálogo de Compras que la API no lista (solo expone el de Ventas),
 * tomadas de las OC ya emitidas. InsertPurchaseOrder las acepta (probadas en `replapi`
 * el 2026-12-17, OC 4872 a 4879). Una condición nueva en el ERP se agrega aquí.
 */
const CONDICIONES_SOLO_COMPRAS: CondicionPago[] = [
  { codigo: "CHEQUE", nombre: "CHEQUE" },
  { codigo: "CHEQUE60", nombre: "CHEQUE 60 DIAS" },
  { codigo: "CHEQUE306090120150", nombre: "CHEQUE 30 60 90 120 150 DIAS" },
  { codigo: "CONTRA-FACTURA", nombre: "CONTRA FACTURA" },
  { codigo: "CREDITO5", nombre: "CREDITO 5 DIAS" },
  { codigo: "CREDITO 30-45", nombre: "CREDITO 30 45 DIAS" },
  { codigo: "TARJETA DE CREDITO", nombre: "TARJETA DE CREDITO" },
  { codigo: "TARJETA DE CREDITO 3", nombre: "TARJETA DE CREDITO 3" },
];

/**
 * Condiciones de pago para crear una OC: las de Sale/GetPaymentConditions (verificado en
 * `replapi` el 2026-11-24) más las que solo están en Compras.
 */
export async function condicionesPago(): Promise<CondicionPago[]> {
  const r = await llamar<{
    success: boolean;
    message?: string | null;
    items?: { code: string; name: string }[] | null;
  }>("/api/Sale/GetPaymentConditions");
  if (!r.success) throw new Error(r.message || "No se pudieron leer las condiciones de pago.");
  const lista = (r.items ?? []).map((c) => ({ codigo: c.code, nombre: c.name }));
  const extras = CONDICIONES_SOLO_COMPRAS.filter((e) => !lista.some((c) => c.codigo === e.codigo));
  // Ordenadas por nombre (30 antes que 120), para encontrarlas en el desplegable.
  return [...lista, ...extras].sort((a, b) => a.nombre.localeCompare(b.nombre, "es", { numeric: true }));
}

export type ProveedorDefontana = {
  /** RUT con puntos y guion: es el `providerID` que pide InsertPurchaseOrder. */
  rut: string;
  nombre: string;
  /** Condición de pago asociada al proveedor en Defontana ("" si no tiene). */
  condicionPago: string;
};

/**
 * Proveedores activos por nombre o RUT (PurchaseOrder/GetProviders, verificado en
 * `replapi` el 2026-11-24: `description` busca por nombre, `legalCode` por RUT
 * exacto con puntos y guion). La condición de pago del proveedor viene en
 * `purchase[0].paymentConditionId`.
 */
export async function buscarProveedores(texto: string): Promise<ProveedorDefontana[]> {
  const t = texto.trim();
  const filtro = /^\d[\d.\-kK]*$/.test(t)
    ? `legalCode=${encodeURIComponent(formatearRut(t))}`
    : `description=${encodeURIComponent(t)}`;
  const r = await llamar<{
    success: boolean;
    message?: string | null;
    providersList?: {
      legalCode: string;
      name: string;
      purchase?: { paymentConditionId?: string | null }[] | null;
    }[];
  }>(`/api/PurchaseOrder/GetProviders?${filtro}&status=1&itemsPerPage=20&pageNumber=0`);
  if (!r.success) throw new Error(r.message || "No se pudieron leer los proveedores.");
  return (r.providersList ?? []).map((p) => ({
    rut: p.legalCode,
    nombre: p.name,
    condicionPago: p.purchase?.[0]?.paymentConditionId ?? "",
  }));
}

/** Despacho de las OC de NEB (el mismo que trae el ERP al crear una OC a mano). */
const DESPACHO_NEB = {
  dispatchContact: "990767096",
  dispatchPhone: "990767096",
  dispatchAddress: "Padre Mariano 391 of 203",
  dispatchDistrict: "PROVIDENCIA",
  dispatchState: "REGION METROPOLITANA",
  dispatchCity: "Santiago",
  dispatchCountry: "CL",
};

export type CrearOCInput = {
  proveedorRut: string;
  centroNegocio: string;
  condicionPago: string;
  /** "YYYY-MM-DD" */
  fechaEmision: string;
  /** "YYYY-MM-DD" */
  fechaRecepcion: string;
  /** OC exenta de IVA (los precios se tratan como monto exento). */
  exenta: boolean;
  comentario: string;
  codigoPedido: string;
  clasificador1?: string;
  clasificador2?: string;
  /** Campos personalizados de lista; vacío = no se envía. */
  estado?: string;
  tipoCompra?: string;
  /** Vacío = pesos. Con otra moneda, `tipoCambio` son los pesos por unidad. */
  moneda?: MonedaOC;
  tipoCambio?: number;
  /** `precio` es el neto unitario en la moneda de la OC; al enviarlo se convierte a pesos con `tipoCambio`. */
  lineas: { codigo: string; cantidad: number; precio: number; comentario?: string }[];
};

/**
 * Crea una OC (PurchaseOrder/InsertPurchaseOrder, contrato del Swagger
 * "Main API v1"; probado en `replapi` el 2026-11-24). Queda en «Ingresado»
 * (approveState PC): alguien la aprueba en Defontana.
 *
 * Campos personalizados: desde la mejora de Defontana en `replapi` (2026-12-09)
 * aceptan Clasificador 1/2, Estado y Tipo Compra, pero rechazan un valor vacío
 * («'' no es una opción válida»): solo se envían los que tienen valor, en el orden
 * del ERP. «Orden de Compra» no se envía (el N° se conoce recién al crearla). Si
 * Defontana rechaza un campo por nombre, se reintenta sin él y se informa en
 * `omitidos` para completarlo a mano.
 */
export async function crearOC(
  input: CrearOCInput
): Promise<{ numero: number; omitidos: string[]; motivos: string[] }> {
  const moneda = input.moneda ?? "PESO";
  // Pesos sin decimales; dólar y UF con dos (verificado en replapi: OC 4880 y 4881).
  const redondear = (n: number) => (moneda === "PESO" ? Math.round(n) : Math.round(n * 100) / 100);
  const details = input.lineas.map((l) => ({
    isService: false,
    productID: l.codigo,
    quantity: l.cantidad,
    // `price` va SIEMPRE en pesos (verificado en replapi el 2026-12-22): el PDF y el ERP lo dividen
    // por el tipo de cambio para mostrarlo en dólares/UF. Mandar el precio en la moneda de la OC
    // lo dejaba en US$0,07 en el PDF. `total` sí va en la moneda de la OC.
    price: moneda === "PESO" ? l.precio : Math.round(l.precio * (input.tipoCambio ?? 1) * 100) / 100,
    total: redondear(l.cantidad * l.precio),
    discount: 0,
    comment: l.comentario ?? "",
    customFields: [],
  }));
  const neto = redondear(details.reduce((a, d) => a + d.total, 0));
  const iva = input.exenta ? 0 : redondear(neto * 0.19);
  const c1 = clasificadorOC(input.clasificador1);
  const c2 = clasificadorOC(input.clasificador2);
  // Solo los que tienen valor, en el orden configurado en el ERP para FCA.
  const customFields = [
    { name: "Clasificador 1", value: c1 },
    { name: "Clasificador 2", value: c2 },
    { name: "Estado", value: (input.estado ?? "").trim() },
    { name: "Tipo Compra", value: (input.tipoCompra ?? "").trim() },
    { name: "Código Pedido", value: input.codigoPedido },
  ].filter((c) => c.value);
  const omitidos: string[] = [];
  const motivos: string[] = [];
  const dia = (ymd: string) => `${ymd}T00:00:00`;

  for (let intento = 0; intento < 5; intento++) {
    const r = await llamar<{
      number?: string | number | null;
      success: boolean;
      message?: string | null;
      exceptionMessage?: string | null;
    }>("/api/PurchaseOrder/InsertPurchaseOrder", {
      method: "POST",
      body: {
        providerID: input.proveedorRut,
        businessCenter: input.centroNegocio,
        coinID: moneda,
        paymentCondition: input.condicionPago,
        // Factura de compra electrónica: el tipo que trae el proveedor y el ERP.
        documentTypeId: "FCA",
        exchangeRate: moneda === "PESO" ? 1 : input.tipoCambio,
        emissionDate: dia(input.fechaEmision),
        expirationDate: dia(input.fechaEmision),
        receiptDate: dia(input.fechaRecepcion),
        amountBeforeTaxes: input.exenta ? 0 : neto,
        modifiers: 0,
        amountExempt: input.exenta ? neto : 0,
        taxes: iva,
        amountTotal: redondear(neto + iva),
        details,
        ...DESPACHO_NEB,
        comment: input.comentario,
        customFields,
        taxesOC: input.exenta ? [] : [{ code: "IVA", percentage: 19, value: iva }],
      },
    });
    const numero = Number(r.number);
    if (r.success && numero) return { numero, omitidos, motivos };
    const msg = r.exceptionMessage || r.message || "Defontana rechazó la OC.";
    const campo = /campo(?: personalizado)? '([^']+)'/.exec(msg)?.[1];
    const idx = customFields.findIndex((c) => c.name === campo);
    if (idx >= 0 && customFields[idx].name !== "Código Pedido") {
      omitidos.push(customFields[idx].name);
      motivos.push(msg);
      customFields.splice(idx, 1);
      continue;
    }
    throw new Error(msg);
  }
  throw new Error("Defontana rechazó los campos personalizados de la OC.");
}

/**
 * Aprueba comercialmente una OC (PurchaseOrder/ApproveCommercial, del Swagger;
 * probado en `replapi` el 2026-12-10: approveState PC → AC, la OC pasa de «Ingresado»
 * a «Aprobado»). Lanza si Defontana responde success:false.
 */
export async function aprobarOC(numero: number): Promise<void> {
  const r = await llamar<{ success: boolean; message?: string | null; exceptionMessage?: string | null }>(
    `/api/PurchaseOrder/ApproveCommercial?number=${numero}`,
    { method: "POST", body: {} }
  );
  if (!r.success) throw new Error(r.exceptionMessage || r.message || "Defontana no aprobó la OC.");
}

/**
 * Anula una OC (PurchaseOrder/UpdateState con Status = 6 «ANULADO», del Swagger;
 * el 7 es «REVERTIR OC»). Lanza si Defontana responde success:false.
 */
export async function anularOC(numero: number): Promise<void> {
  const r = await llamar<{ success: boolean; message?: string | null; exceptionMessage?: string | null }>(
    `/api/PurchaseOrder/UpdateState?Number=${numero}&Status=6`
  );
  if (!r.success) throw new Error(r.exceptionMessage || r.message || "Defontana no anuló la OC.");
}

/** Código con el que la planilla de pedidos guarda un artículo que no está en el catálogo. */
export const CODIGO_ARTICULO_MANUAL = "MANUAL";

export type CategoriaArticulo = { id: number; nombre: string };
export type UnidadArticulo = { codigo: string; nombre: string };

/** Categorías de artículos (Sale/GetCategories; en `replapi` hay 68, tipo "A" = artículo). */
export async function categoriasArticulo(): Promise<CategoriaArticulo[]> {
  const r = await llamar<{
    success: boolean;
    message?: string | null;
    categoriesList?: { categoryID: number; description: string; type?: string }[] | null;
  }>("/api/Sale/GetCategories?itemsPerPage=200&pageNumber=0");
  if (!r.success) throw new Error(r.message || "No se pudieron leer las categorías.");
  const lista = r.categoriesList ?? [];
  return lista
    .filter((c) => (c.type ?? "A") === "A")
    .map((c) => ({ id: c.categoryID, nombre: c.description }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
}

/** Unidades de medida (Sale/GetUnits). Defontana acepta cualquier texto al crear un artículo, por eso se valida contra este catálogo. */
export async function unidadesArticulo(): Promise<UnidadArticulo[]> {
  const r = await llamar<{
    success: boolean;
    message?: string | null;
    unitList?: { code: string; description: string }[] | null;
  }>("/api/Sale/GetUnits?itemsPerPage=100&pageNumber=0");
  if (!r.success) throw new Error(r.message || "No se pudieron leer las unidades.");
  return (r.unitList ?? []).map((u) => ({ codigo: u.code, nombre: u.description }));
}

/**
 * Prefijo de código por categoría y último correlativo conocido de cada prefijo
 * (medido en Defontana el 2026-11-24). NEB codifica los artículos como
 * 4 letras + 4 dígitos (CACU0014); varias categorías comparten prefijo, por eso
 * el correlativo es por prefijo. Es solo el punto de partida: `crearArticulo`
 * sigue subiendo mientras Defontana responda «ya existe».
 */
const CODIGO_POR_CATEGORIA: Record<number, [prefijo: string, ultimo: number]> = {
  1: ["ESAC", 6], 2: ["ACAC", 33], 3: ["ACEQ", 49], 4: ["AICA", 106], 5: ["AIPX", 20],
  6: ["BBAC", 4], 7: ["BBEQ", 125], 8: ["BBRP", 5], 9: ["CDAC", 63], 10: ["CDEQ", 9],
  11: ["CDRP", 52], 12: ["CACU", 19], 13: ["CAFE", 20], 14: ["CAPX", 4], 15: ["CAPR", 38],
  16: ["CAPV", 10], 17: ["COCL", 13], 18: ["ELCO", 22], 19: ["ELGN", 288], 20: ["ELTA", 2],
  21: ["EPEQ", 3], 22: ["EPGN", 116], 23: ["EPRO", 83], 24: ["EXEQ", 56], 25: ["FJGN", 280],
  26: ["FIBR", 156], 27: ["FICU", 214], 28: ["FIFE", 183], 29: ["FIGV", 83], 30: ["FINX", 24],
  31: ["FIPX", 123], 32: ["FIPR", 179], 33: ["FIPV", 85], 34: ["FIRN", 68], 35: ["HEEL", 50],
  36: ["HEIN", 31], 37: ["HEMA", 193], 38: ["HEOM", 5], 39: ["ITAA", 13], 40: ["ITGN", 363],
  41: ["ITOF", 57], 42: ["ICAC", 29], 43: ["ICEQ", 9], 44: ["MECD", 7], 45: ["RAAC", 8],
  46: ["RAEQ", 57], 47: ["SUCE", 5], 48: ["SUMD", 3], 49: ["VABO", 30], 50: ["VAGL", 17],
  51: ["VAIC", 112], 52: ["VAMP", 13], 53: ["VAMO", 21], 54: ["VEAC", 24], 55: ["VECS", 60],
  56: ["VECF", 14], 57: ["VEDU", 38], 58: ["VEEQ", 85], 59: ["VEIV", 51], 60: ["VETM", 2],
  62: ["TAEQ", 4], 63: ["TAEQ", 4], 64: ["AREQ", 1], 65: ["ARVE", 1], 66: ["ARMA", 1],
  67: ["ESAE", 6], 68: ["TEIF", 2], 69: ["SECO", 2],
};

/** Si se puede crear un artículo con esa categoría (debe tener prefijo de código). */
export function categoriaCreable(categoriaId: number): boolean {
  return Number.isInteger(categoriaId) && categoriaId > 0 && categoriaId in CODIGO_POR_CATEGORIA;
}

const armarCodigo = (prefijo: string, n: number) => `${prefijo}${String(n).padStart(4, "0")}`;

/**
 * Código que debería tocarle al próximo artículo de la categoría: el primero
 * libre según los códigos conocidos. El definitivo lo confirma Defontana al crear.
 */
export function codigoProbable(categoriaId: number, usados: Set<string>): string | null {
  if (!categoriaCreable(categoriaId)) return null;
  const [prefijo, ultimo] = CODIGO_POR_CATEGORIA[categoriaId];
  let n = ultimo + 1;
  while (usados.has(armarCodigo(prefijo, n))) n++;
  return armarCodigo(prefijo, n);
}

/**
 * Crea un artículo en Defontana (Sale/SaveProduct, probado en `replapi` el
 * 2026-11-24) con el siguiente código libre de su categoría. Devuelve el código.
 * Un código repetido responde `success:false` «ya existe» (no sobrescribe).
 */
export async function crearArticulo(input: {
  nombre: string;
  unidad: string;
  categoriaId: number;
  /** Precio de compra neto (solo informativo en el maestro). */
  precio?: number;
  /** Códigos que ya se sabe que existen: se saltan sin preguntar a Defontana. */
  usados?: Set<string>;
}): Promise<string> {
  // Sin categoría válida el artículo no se crea (regla de Adquisiciones).
  const base = categoriaCreable(input.categoriaId)
    ? CODIGO_POR_CATEGORIA[input.categoriaId]
    : undefined;
  if (!base) {
    throw new Error(
      `Un artículo no se crea sin categoría válida (categoría ${input.categoriaId}).`
    );
  }
  const [prefijo, ultimo] = base;
  for (let n = ultimo + 1, intentos = 0; intentos < 40; n++) {
    const codigo = armarCodigo(prefijo, n);
    if (input.usados?.has(codigo)) continue;
    intentos++;
    const r = await llamar<{
      success: boolean;
      message?: string | null;
      exceptionMessage?: string | null;
    }>("/api/Sale/SaveProduct", {
      method: "POST",
      body: {
        code: codigo,
        name: input.nombre.trim().toUpperCase(),
        unit: input.unidad,
        price: input.precio ?? 0,
        description: "",
        categoryID: input.categoriaId,
        isService: false,
        usaLotes: false,
      },
    });
    if (r.success) return codigo;
    const msg = r.exceptionMessage || r.message || "";
    if (/ya existe/i.test(msg)) continue;
    throw new Error(msg || "Defontana rechazó la creación del artículo.");
  }
  throw new Error(`No se encontró un código libre para el prefijo ${prefijo}.`);
}

/**
 * Modifica nombre, unidad y/o categoría de un artículo existente (Sale/UpdateProduct; probado en
 * `replapi` el 2026-12-21). OJO: UpdateProduct pisa todo lo que no se le manda. Sin reenviar
 * `externalCode`/`internalCode`, Defontana los deja en null. Por eso se lee el artículo completo y
 * se reenvía tal cual, cambiando solo lo pedido. El código del artículo NO cambia, aunque cambie
 * la categoría. Verifica al final que nada más haya cambiado.
 */
export async function modificarArticulo(input: {
  codigo: string;
  nombre?: string;
  unidad?: string;
  categoriaId?: number;
}): Promise<ProductoDefontana> {
  const leer = async () => {
    const r = await llamar<{
      success: boolean;
      message?: string | null;
      productList?: (ProductoDefontana & { idImptoAd?: string | null })[] | null;
    }>(`/api/Sale/GetProducts?status=1&itemsPerPage=20&pageNumber=1&code=${encodeURIComponent(input.codigo)}`);
    if (!r.success) throw new Error(r.message || "No se pudo leer el artículo en Defontana.");
    return (r.productList ?? []).find((p) => p.code === input.codigo);
  };
  const actual = await leer();
  if (!actual) throw new Error(`El artículo ${input.codigo} no existe (o está inactivo) en Defontana.`);
  const nuevo = {
    nombre: input.nombre?.trim().toUpperCase() || actual.name || "",
    unidad: input.unidad || actual.unit || "UN",
    categoriaId: input.categoriaId ?? actual.categoryID ?? 0,
  };
  if (!nuevo.nombre || !nuevo.categoriaId) throw new Error("Faltan datos del artículo.");
  const r = await llamar<{ success: boolean; message?: string | null; exceptionMessage?: string | null }>(
    "/api/Sale/UpdateProduct",
    {
      method: "POST",
      body: {
        code: actual.code,
        externalCode: actual.externalCode ?? null,
        internalCode: actual.internalCode ?? null,
        name: nuevo.nombre,
        unit: nuevo.unidad,
        price: actual.sellPrice ?? 0,
        description: actual.detailedDescription ?? "",
        categoryID: nuevo.categoriaId,
        isService: actual.type === "S",
        idImptoAd: (actual as { idImptoAd?: string | null }).idImptoAd ?? null,
      },
    }
  );
  if (!r.success) throw new Error(r.exceptionMessage || r.message || "Defontana rechazó el cambio.");
  const despues = await leer();
  if (
    despues &&
    ((despues.externalCode ?? null) !== (actual.externalCode ?? null) ||
      (despues.internalCode ?? null) !== (actual.internalCode ?? null) ||
      (despues.sellPrice ?? 0) !== (actual.sellPrice ?? 0))
  ) {
    throw new Error(
      `Se cambió el artículo ${input.codigo}, pero Defontana modificó además otros datos (códigos o precio). Revísalo en el maestro de artículos.`
    );
  }
  return despues ?? { ...actual, name: nuevo.nombre, unit: nuevo.unidad, categoryID: nuevo.categoriaId };
}

/**
 * PDF imprimible de la OC tal como lo genera Defontana
 * (PurchaseOrder/GetPurchaseOrderPDFDocumentBase64, el contenido llega en base64);
 * null si no se pudo obtener.
 */
export async function pdfDeOC(numero: number): Promise<Buffer | null> {
  const r = await llamar<{ success?: boolean; document?: string | null }>(
    `/api/PurchaseOrder/GetPurchaseOrderPDFDocumentBase64?Number=${numero}`
  );
  if (!r.success || !r.document) return null;
  const datos = Buffer.from(r.document, "base64");
  // Un PDF real empieza con «%PDF»: si no, es un error disfrazado de documento.
  return datos.subarray(0, 4).toString("latin1") === "%PDF" ? datos : null;
}

export type ResumenDocsOC = {
  facturas: number;
  notasCredito: number;
  /** Partes de entrada por tipo de documento de inventario (PE, PE_CD, CI). */
  inventario: Record<string, number>;
  /** Total con IVA facturado contra la OC (facturas menos notas de crédito). */
  facturado: number;
  /** Total con IVA de la OC (PurchaseOrder/Get.amountTotal). */
  ocTotal: number;
  /** Neto facturado (afecto + exento, menos notas de crédito); null si no se pudo leer. */
  facturadoNeto: number | null;
  /** Neto ingresado a bodega con PE y PE_CD (cantidad × precio); null si no se pudo leer. */
  ingresadoNeto: number | null;
  estado: string;
  /** Nombre del proveedor de la OC. */
  proveedor: string;
  /** "YYYY-MM-DD" */
  fecha: string;
  pedidas: number;
  recibidas: number;
  /** Cantidad pedida y recibida de cada artículo de la OC, por código (suma si el código se repite). */
  lineas: Record<
    string,
    { pedida: number; recibida: number; /** Neto de la línea(s), ya con descuento. */ monto: number; precioVaria?: boolean }
  >;
  /**
   * Estado de pago de las facturas (sin notas de crédito), según el saldo contable de
   * Purchase/List (accoutingBalance: 0 = pagada). null si no hay facturas o no se pudo leer.
   */
  pago: { pagadas: number; parciales: number; impagas: number; saldo: number } | null;
};

/**
 * Saldo por pagar de facturas de compra, leído de Purchase/List del día de emisión de
 * cada una (un solo listado por día). Devuelve, por clave «proveedor|número», el saldo
 * y el total; las que no se encuentran no aparecen.
 */
async function saldosDeFacturas(
  docs: { provider?: string; documentNumber?: number | string; emissionDate?: string }[]
): Promise<Map<string, { saldo: number; total: number }>> {
  const limpio = (s: string) => s.replace(/\.0$/, "").trim();
  const num = (s: unknown) => Math.abs(Number(String(s ?? "").replace(/[^\d.-]/g, "").replace(/,/g, "")) || 0);
  const out = new Map<string, { saldo: number; total: number }>();
  const dias = Array.from(new Set(docs.map((d) => (d.emissionDate ?? "").slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))));
  for (const dia of dias) {
    // La factura puede registrarse días después de emitida: el listado se filtra
    // por la fecha de registro, así que se cubre la emisión y los 10 días siguientes.
    const fin = new Date(new Date(`${dia}T12:00:00Z`).getTime() + 10 * 864e5).toISOString().slice(0, 10);
    for (let pagina = 0; pagina < 8; pagina++) {
      const l = await llamar<{
        data?: {
          data?: {
            providerLegalCode?: string;
            providerId?: string;
            documentNumber?: string | number;
            documentTotal?: string | number;
            accoutingBalance?: number | string;
          }[];
          recordsTotal?: number;
          error?: string | null;
        } | null;
      }>(
        `/api/Purchase/List?StartDate=${dia}T00:00:00.000Z&FinishDate=${fin}T23:59:59.000Z&ItemsPerPage=100&Page=${pagina}&SiiDocumentCode=0`
      );
      // Servicio de facturación de Defontana caído: lista vacía con éxito; no es "sin saldo".
      if (l.data?.error) return out;
      const filas = l.data?.data ?? [];
      for (const f of filas) {
        const numDoc = limpio(String(f.documentNumber ?? ""));
        for (const d of docs) {
          if ((d.emissionDate ?? "").slice(0, 10) !== dia || limpio(String(d.documentNumber ?? "")) !== numDoc) continue;
          if (d.provider !== f.providerLegalCode && d.provider !== f.providerId) continue;
          out.set(`${d.provider}|${numDoc}`, { saldo: Math.abs(Number(f.accoutingBalance) || 0), total: num(f.documentTotal) });
        }
      }
      if ((pagina + 1) * 100 >= (l.data?.recordsTotal ?? filas.length)) break;
    }
  }
  return out;
}

/**
 * Cuántos documentos tiene una OC y cuánto se ha facturado, sin traer el
 * detalle de cada uno (avisos de la franja de la OC y bandeja «Qué hacer hoy»).
 * Cada consulta falla por separado: si una cae, esa parte queda en cero y el
 * resultado no se da por completo (para no cachearlo como definitivo).
 */
export async function resumenDocsOC(numero: number): Promise<ResumenDocsOC & { completo: boolean }> {
  const res: ResumenDocsOC = {
    facturas: 0,
    notasCredito: 0,
    inventario: {},
    facturado: 0,
    ocTotal: 0,
    facturadoNeto: null,
    ingresadoNeto: null,
    estado: "",
    proveedor: "",
    fecha: "",
    pedidas: 0,
    recibidas: 0,
    lineas: {},
    pago: null,
  };
  let completo = true;
  await Promise.all([
    (async () => {
      try {
        const d = await documentosDeOC(numero);
        if (!d.completo) completo = false;
        const docs = d.documents ?? [];
        // Estado de pago de las facturas (las notas de crédito no cuentan).
        const facs = docs.filter((x) => !/^NC|nota de cr/i.test(x.documentType ?? "")).slice(0, 10);
        if (facs.length > 0) {
          try {
            const saldos = await saldosDeFacturas(facs);
            const pago = { pagadas: 0, parciales: 0, impagas: 0, saldo: 0 };
            let todas = true;
            for (const x of facs) {
              const s = saldos.get(`${x.provider}|${String(x.documentNumber ?? "").replace(/\.0$/, "").trim()}`);
              if (!s) {
                todas = false;
                continue;
              }
              pago.saldo += s.saldo;
              if (s.saldo === 0) pago.pagadas++;
              else if (s.saldo < s.total - 1) pago.parciales++;
              else pago.impagas++;
            }
            if (todas) res.pago = pago;
            else completo = false;
          } catch {
            completo = false;
          }
        }
        for (const x of docs) {
          const total = Math.abs(Number(x.total) || 0);
          if (/^NC|nota de cr/i.test(x.documentType ?? "")) {
            res.notasCredito++;
            res.facturado -= total;
          } else {
            res.facturas++;
            res.facturado += total;
          }
        }
        // Neto de cada documento (Purchase/Get: amountBeforeTaxes + amountExempt).
        if (docs.length > 0) {
          let neto = 0;
          let ok = true;
          await Promise.all(
            docs.slice(0, 10).map(async (x) => {
              try {
                const g = await llamar<{
                  data?: { amountBeforeTaxes?: number; amountExempt?: number };
                  amountBeforeTaxes?: number;
                  amountExempt?: number;
                }>(
                  `/api/Purchase/Get?Provider=${encodeURIComponent(x.provider ?? "")}&DocumentType=${encodeURIComponent(x.documentType ?? "")}&Number=${encodeURIComponent(String(x.documentNumber ?? ""))}`
                );
                const b = g.data ?? g;
                if (typeof b.amountBeforeTaxes !== "number") {
                  ok = false;
                  return;
                }
                const n = b.amountBeforeTaxes + (Number(b.amountExempt) || 0);
                neto += /^NC|nota de cr/i.test(x.documentType ?? "") ? -Math.abs(n) : n;
              } catch {
                ok = false;
              }
            })
          );
          if (ok) res.facturadoNeto = neto;
          else completo = false;
        } else {
          res.facturadoNeto = 0;
        }
      } catch {
        completo = false;
      }
    })(),
    (async () => {
      try {
        const d = await llamar<{
          receptionDocumentList?: {
            inventoryDocumentList?: { docTypeInv?: string; numberDocInv?: string; fiscalYear?: string }[];
          }[];
        }>(`/api/PurchaseOrder/GetReceptionDocuments?Number=${numero}`);
        const ingresos: { tipo: string; numero: string; anio: string }[] = [];
        for (const rc of d.receptionDocumentList ?? []) {
          for (const x of rc.inventoryDocumentList ?? []) {
            const t = x.docTypeInv ?? "";
            if (t) res.inventario[t] = (res.inventario[t] ?? 0) + 1;
            if ((t === "PE" || t === "PE_CD") && x.numberDocInv && x.fiscalYear) {
              ingresos.push({ tipo: t, numero: x.numberDocInv, anio: x.fiscalYear });
            }
          }
        }
        // Neto ingresado: cantidad × precio de las líneas de cada PE / PE_CD.
        let neto = 0;
        let ok = true;
        await Promise.all(
          ingresos.slice(0, 12).map(async (r) => {
            try {
              const g = await llamar<{
                stockLoadOutputData?: { details?: { count?: number; price?: number }[] } | null;
              }>(
                `/api/Inventory/GetDocument?DocumentTypeId=${encodeURIComponent(r.tipo)}&Folio=${encodeURIComponent(r.numero)}&FiscalYear=${encodeURIComponent(r.anio)}`
              );
              const s = g.stockLoadOutputData;
              if (!s) {
                ok = false;
                return;
              }
              neto += Math.round(
                (s.details ?? []).reduce((a, x) => a + (Number(x.count) || 0) * (Number(x.price) || 0), 0)
              );
            } catch {
              ok = false;
            }
          })
        );
        if (ok) res.ingresadoNeto = neto;
        else completo = false;
      } catch {
        completo = false;
      }
    })(),
    (async () => {
      try {
        const r = await llamar<{
          purchaseOrderData?: {
            receiptState?: string;
            approveState?: string;
            emissionState?: string;
            emissionDate?: string;
            amountTotal?: number;
            providerInfo?: { name?: string | null } | null;
            purchaseOrderDetail?: { productId?: string; quantity?: number; receivedQuantity?: number; amount?: number }[];
          } | null;
        }>(`/api/PurchaseOrder/Get?Number=${numero}`);
        const o = r.purchaseOrderData;
        if (o) {
          res.ocTotal = Number(o.amountTotal) || 0;
          res.estado = estadoTextoOC(o);
          res.proveedor = (o.providerInfo?.name ?? "").trim();
          res.fecha = (o.emissionDate ?? "").slice(0, 10);
          for (const l of o.purchaseOrderDetail ?? []) {
            res.pedidas += Number(l.quantity) || 0;
            res.recibidas += Number(l.receivedQuantity) || 0;
            const cod = (l.productId ?? "").trim();
            if (cod) {
              const a = res.lineas[cod] ?? { pedida: 0, recibida: 0, monto: 0 };
              const unit = Number(l.quantity) > 0 ? (Number(l.amount) || 0) / Number(l.quantity) : 0;
              if (a.pedida > 0 && Math.abs(unit - a.monto / a.pedida) > 1) a.precioVaria = true;
              a.monto += Number(l.amount) || 0;
              a.pedida += Number(l.quantity) || 0;
              a.recibida += Number(l.receivedQuantity) || 0;
              res.lineas[cod] = a;
            }
          }
        }
      } catch {
        completo = false;
      }
    })(),
  ]);
  return { ...res, completo };
}

/**
 * Fecha, total y clasificadores (cabecera) de un documento de inventario; null
 * si Defontana no lo encuentra. Solo lectura (Inventory/GetDocument).
 */
export async function leerClasificadoresInventario(
  tipo: string,
  folio: number,
  anio: number
): Promise<{ fecha: string; total: number; clasificador1: string; clasificador2: string } | null> {
  const g = await llamar<{
    stockLoadOutputData?: {
      date?: string;
      analysis?: { clasifier1?: string | null; clasifier2?: string | null } | null;
      details?: { count?: number; price?: number }[];
    } | null;
  }>(
    `/api/Inventory/GetDocument?DocumentTypeId=${encodeURIComponent(tipo)}&Folio=${folio}&FiscalYear=${anio}`
  );
  const s = g.stockLoadOutputData;
  if (!s) return null;
  return {
    fecha: (s.date ?? "").slice(0, 10),
    total: Math.round((s.details ?? []).reduce((a, d) => a + (Number(d.count) || 0) * (Number(d.price) || 0), 0)),
    clasificador1: (s.analysis?.clasifier1 ?? "").trim(),
    clasificador2: (s.analysis?.clasifier2 ?? "").trim(),
  };
}

export type DocumentoInventario = {
  tipo: string;
  tipoNombre: string;
  folio: number;
  anio: number;
  /** "YYYY-MM-DD" */
  fecha: string;
  estado: string;
  bodegaOrigen: string;
  bodegaDestino: string;
  /** Código del centro de negocio (la ruta le agrega el nombre). */
  centro: string;
  clasificador1: string;
  clasificador2: string;
  glosa: string;
  lineas: { codigo: string; descripcion: string; cantidad: number; precio: number }[];
  total: number;
};

/**
 * Detalle de un documento de inventario (CI, PE, PE_CD…): solo lectura, Inventory/GetDocument.
 * Si no se conoce el año, se prueba el actual y los dos anteriores.
 */
export async function detalleDocumentoInventario(
  tipo: string,
  folio: number,
  anio?: number
): Promise<DocumentoInventario | null> {
  const actual = new Date().getFullYear();
  const anios = anio ? [anio] : [actual, actual - 1, actual - 2];
  for (const a of anios) {
    const g = await llamar<{
      stockLoadOutputData?: {
        documentTypeId?: string | null;
        documentName?: string | null;
        date?: string;
        state?: string | null;
        originStowageId?: string | null;
        destinationStowageId?: string | null;
        businessCenterId?: string | null;
        gloss?: string | null;
        analysis?: { businessCenter?: string | null; clasifier1?: string | null; clasifier2?: string | null } | null;
        details?: { articleId?: string | null; productName?: string | null; description?: string | null; count?: number; price?: number }[] | null;
      } | null;
    }>(`/api/Inventory/GetDocument?DocumentTypeId=${encodeURIComponent(tipo)}&Folio=${folio}&FiscalYear=${a}`).catch(() => null);
    const s = g?.stockLoadOutputData;
    if (!s) continue;
    const lineas = (s.details ?? []).map((d) => ({
      codigo: (d.articleId ?? "").trim(),
      descripcion: (d.productName ?? d.description ?? "").trim(),
      cantidad: Number(d.count) || 0,
      precio: Number(d.price) || 0,
    }));
    return {
      tipo: s.documentTypeId ?? tipo,
      tipoNombre: (s.documentName ?? "").trim(),
      folio,
      anio: a,
      fecha: (s.date ?? "").slice(0, 10),
      estado: (s.state ?? "").trim(),
      bodegaOrigen: (s.originStowageId ?? "").trim(),
      bodegaDestino: (s.destinationStowageId ?? "").trim(),
      centro: (s.analysis?.businessCenter ?? s.businessCenterId ?? "").trim(),
      clasificador1: (s.analysis?.clasifier1 ?? "").trim(),
      clasificador2: (s.analysis?.clasifier2 ?? "").trim(),
      glosa: (s.gloss ?? "").trim(),
      lineas,
      total: Math.round(lineas.reduce((x, l) => x + l.cantidad * l.precio, 0)),
    };
  }
  return null;
}

export type ProductoDefontana = {
  code?: string;
  name?: string;
  categoryID?: number | null;
  externalCode?: string | null;
  internalCode?: string | null;
  active?: string | null;
  type?: string | null;
  unit?: string | null;
  coinID?: string | null;
  sellPrice?: number | null;
  stock?: number | null;
  usesLotes?: boolean;
  usesSeries?: boolean;
  availableSale?: boolean;
  creationDate?: string | null;
  detailedDescription?: string | null;
  comment?: string | null;
};

/**
 * Todos los artículos activos del maestro (Sale/GetProducts; las páginas parten
 * en 1). Falla si llegan menos de los que Defontana dice tener.
 */
export async function productosActivos(): Promise<ProductoDefontana[]> {
  const pagina = async (n: number) => {
    const r = await llamar<{
      success: boolean;
      message?: string | null;
      totalItems?: number;
      productList?: ProductoDefontana[] | null;
    }>(`/api/Sale/GetProducts?status=1&itemsPerPage=100&pageNumber=${n}`);
    if (!r.success) throw new Error(r.message || "No se pudieron leer los artículos.");
    return r;
  };
  const primera = await pagina(1);
  const total = primera.totalItems ?? 0;
  const productos = [...(primera.productList ?? [])];
  const paginas = Math.ceil(total / 100);
  // De a 6 en paralelo para no saturar la API.
  for (let desde = 2; desde <= paginas; desde += 6) {
    const lote = Array.from({ length: Math.min(6, paginas - desde + 1) }, (_, i) => pagina(desde + i));
    for (const r of await Promise.all(lote)) productos.push(...(r.productList ?? []));
  }
  if (total === 0 || productos.length < total) {
    throw new Error(
      `Defontana entregó ${productos.length} de ${total} artículos. No se actualizó el catálogo; reintenta.`
    );
  }
  return productos;
}

// ---------------------------------------------------------------------------
// Línea de crédito con un proveedor: OC sin consumir, facturas y cheques pendientes.
// ---------------------------------------------------------------------------

/** Cuenta contable «CHEQUES POR PAGAR» (plan de cuentas de NEB, verificado en producción). */
const CUENTA_CHEQUES_POR_PAGAR = "2110703003";
/** «TARJETA VISA EMPRESA» (2.1.1010.30.20): compras a proveedores pagadas con tarjeta de crédito (comprobante Pago_Con_TC, una partida por cuota). */
const CUENTA_TARJETA = "2110103020";
/** «Anticipo a proveedores» (1.1.1040.50.02): lo que ya se pagó por adelantado. */
const CUENTA_ANTICIPOS = "1110405002";
/** Estados de OC que todavía comprometen la línea mientras no se facture. */
const ESTADOS_OC_VIVAS = ["aprobado", "parcialmente recepcionado", "completamente recepcionado"];

/** Anticipo a proveedor sin aplicar, por documento (factura a la que se pagó por adelantado). */
export type AnticipoDoc = { tipo: string; numero: string; monto: number; comprobante: string; fecha: string };
/** Anticipo ya aplicado por completo (saldo 0): el comprobante que lo pagó y el que lo aplicó. */
export type AnticipoAplicado = { tipo: string; numero: string; monto: number; comprobante: string; fecha: string; aplicadoEn: string; fechaAplicacion: string };

export type DocPendienteProveedor = {
  cuenta: string;
  tipo: string;
  numero: string;
  /** Saldo neto del documento (CLP); positivo = se debe. */
  monto: number;
  /** "YYYY-MM-DD" del vencimiento más próximo de lo que se debe. */
  vence: string;
  esCheque: boolean;
  /** Cuota de tarjeta de crédito por pagar (cuenta Tarjeta Visa Empresa). */
  esTarjeta?: boolean;
  /** N° de la OC a la que está asociada la factura (si se encontró). */
  oc?: string;
  /** Nombre del centro de negocio de la(s) OC asociada(s). */
  centro?: string;
  /** Cuotas de la factura (una por vencimiento): lo cargado, lo abonado y el saldo de cada una. */
  cuotas?: CuotaDoc[];
};

export type CuotaDoc = { vence: string; deuda: number; abonos: number; saldo: number };

export type OCSinConsumir = {
  numero: number;
  fecha: string;
  centro: string;
  estado: string;
  total: number;
  facturado: number;
  /** Lo que de la OC aún no se factura (total − facturado, mínimo 0). */
  pendiente: number;
};

export type LineaProveedor = {
  rut: string;
  /** null si no se pudo calcular esa parte (ver `avisos`). */
  ocsSinConsumir: number | null;
  facturasPendientes: number | null;
  chequesPendientes: number | null;
  /** Cuotas de tarjeta de crédito por pagar (cuenta Tarjeta Visa Empresa). */
  tarjetaPendiente: number | null;
  /** Anticipos a proveedores sin aplicar (suman a la línea disponible). */
  anticipos: number | null;
  anticiposDetalle: AnticipoDoc[];
  /** Anticipos del año ya aplicados del todo (informativo; no suman a la línea). */
  anticiposAplicados: AnticipoAplicado[];
  ocs: OCSinConsumir[];
  documentos: DocPendienteProveedor[];
  /** Condición de pago más usada en las OC del proveedor (p. ej. CHEQUE306090). */
  condicionPago: string;
  avisos: string[];
};

const soloEnteros = (s: unknown) => Number(String(s ?? "").replace(/[^\d-]/g, "")) || 0;

/**
 * Documentos de compra pendientes de pago de un proveedor, por RUT
 * (Accounting/GetPurchaseDocumentsToPay: partidas abiertas de la cuenta del proveedor).
 * El endpoint devuelve también partidas ya saldadas como pares de signo opuesto, así que
 * se suman por documento y solo quedan los que tienen saldo. No usa Purchase/List.
 */
async function documentosPendientesProveedor(rut: string): Promise<DocPendienteProveedor[]> {
  type Partida = {
    idTipoDocumento?: string;
    idCuenta?: string;
    series?: string | null;
    number?: number;
    expirationDate?: string;
    amount?: number;
  };
  type Pagina = { documents?: Partida[]; totalItems?: number; success?: boolean; message?: string };
  const url = (p: number) =>
    `/api/Accounting/GetPurchaseDocumentsToPay?fileID=${encodeURIComponent(rut)}&ItemsPerPage=100&Page=${p}`;
  // OJO: este endpoint pagina desde 0 (Page=0 es la primera página; con Page=1 un proveedor
  // con menos de 100 partidas devuelve vacío).
  const primera = await llamar<Pagina>(url(0));
  if (primera.success === false) throw new Error(primera.message || "No se pudieron leer los documentos por pagar.");
  const partidas: Partida[] = [...(primera.documents ?? [])];
  const paginas = Math.min(60, Math.ceil((primera.totalItems ?? 0) / 100));
  for (let p = 1; p < paginas; p += 6) {
    const lote = await Promise.all(
      Array.from({ length: Math.min(6, paginas - p) }, (_, k) => llamar<Pagina>(url(p + k)))
    );
    for (const r of lote) partidas.push(...(r.documents ?? []));
  }
  const porDoc = new Map<
    string,
    { cuenta: string; tipo: string; numero: string; neto: number; positivas: string[]; todas: string[]; cuotas: Map<string, { deuda: number; abonos: number }> }
  >();
  for (const x of partidas) {
    const clave = `${x.idCuenta}|${x.idTipoDocumento}|${x.series ?? ""}|${x.number}`;
    const d: NonNullable<ReturnType<typeof porDoc.get>> = porDoc.get(clave) ?? {
      cuenta: x.idCuenta ?? "",
      tipo: x.idTipoDocumento ?? "",
      numero: String(x.number ?? ""),
      neto: 0,
      positivas: [],
      todas: [],
      cuotas: new Map(),
    };
    const venc = (x.expirationDate ?? "").slice(0, 10);
    const monto = Number(x.amount) || 0;
    const cuota = d.cuotas.get(venc) ?? { deuda: 0, abonos: 0 };
    if (monto > 0) cuota.deuda += monto;
    else cuota.abonos -= monto;
    d.cuotas.set(venc, cuota);
    d.neto += Number(x.amount) || 0;
    d.todas.push(venc);
    if ((Number(x.amount) || 0) > 0) d.positivas.push(venc);
    porDoc.set(clave, d);
  }
  return Array.from(porDoc.values())
    .filter((d) => Math.abs(d.neto) > 0.5)
    .map((d) => ({
      cuenta: d.cuenta,
      tipo: d.tipo,
      numero: d.numero,
      monto: d.neto,
      vence: (d.positivas.length > 0 ? d.positivas : d.todas).sort()[0] ?? "",
      esCheque: d.cuenta === CUENTA_CHEQUES_POR_PAGAR,
      cuotas: Array.from(d.cuotas.entries())
        .map(([vence, c]) => ({ vence, deuda: c.deuda, abonos: c.abonos, saldo: c.deuda - c.abonos }))
        .sort((a, b) => a.vence.localeCompare(b.vence)),
    }))
    // El vencimiento que importa es el de la primera cuota que aún tiene saldo.
    .map((d) => ({ ...d, vence: d.cuotas.find((c) => c.saldo > 0.5)?.vence ?? d.vence }))
    .sort((a, b) => a.vence.localeCompare(b.vence));
}

export type LineaCheque = {
  rut: string;
  tipo: string;
  numero: string;
  /** Haber − debe de la partida (CLP): positivo = se emitió, negativo = se cobró. */
  neto: number;
  vence: string;
  cuenta: string;
  /** Tipo del comprobante de donde sale la partida y su fecha (YYYY-MM-DD). */
  origen: string;
  fecha: string;
  /** N° del comprobante, para no contar dos veces el que está en la planilla y en la API. */
  comp: string;
};

/** Líneas contables ya leídas (planilla de movimientos) y hasta qué fecha de comprobante llegan. */
export type BaseContable = { lineas: LineaCheque[]; hasta: string };

/** Comprobantes que mueven las cuentas de cheques por pagar y de anticipos a proveedores. */
const TIPOS_CON_ANTICIPO = ["Cheque por pagar", "EGRESO", "TRASPASO", "ADELANTO PROVEEDOR", "Pago_Con_TC"];

let memoCheques: { ts: number; clave: string; datos: Promise<LineaCheque[]> } | null = null;

/**
 * Partidas de la cuenta «Cheques por pagar» de TODOS los proveedores: cheques emitidos
 * (comprobantes «Cheque por pagar», haber) y cobrados (comprobantes EGRESO, debe).
 * Los cheques aún no vencidos no pueden estar cobrados, así que los EGRESO solo se leen
 * desde el corte (hoy − 30 días): un cheque vencido hace más que eso se da por cobrado.
 * Se guarda 5 min en memoria porque la lectura es una llamada por comprobante.
 */
/** Una repetición si Defontana no responde a la primera (hay llamadas en paralelo). */
async function conReintento<T>(f: () => Promise<T>): Promise<T> {
  try {
    return await f();
  } catch {
    await new Promise((r) => setTimeout(r, 800));
    return f();
  }
}

type DetalleVoucher = {
  accountCode?: string;
  fileId?: string;
  debit?: number;
  credit?: number;
  documentType?: string;
  documentNumber?: string | number;
  documentExpirationDate?: string | null;
}[];

/** Líneas de las cuentas de cheques, anticipos y tarjeta de un comprobante leído de la API. */
function lineasDeVoucher(cab: { voucherType: string; number: number; date?: string }, detail: DetalleVoucher | undefined): LineaCheque[] {
  const out: LineaCheque[] = [];
  for (const l of detail ?? []) {
    if (l.accountCode !== CUENTA_CHEQUES_POR_PAGAR && l.accountCode !== CUENTA_ANTICIPOS && l.accountCode !== CUENTA_TARJETA) continue;
    out.push({
      cuenta: l.accountCode,
      origen: cab.voucherType,
      fecha: (cab.date ?? "").slice(0, 10),
      comp: `${cab.voucherType}|${cab.number}`,
      rut: l.fileId ?? "",
      tipo: l.documentType ?? "",
      numero: String(l.documentNumber ?? "").replace(/\.0$/, ""),
      neto: (Number(l.credit) || 0) - (Number(l.debit) || 0),
      vence: (l.documentExpirationDate ?? "").slice(0, 10),
    });
  }
  return out;
}

const rutNorm = (s: string) => s.replace(/[.\s]/g, "").replace(/^0+/, "").toLowerCase();

/**
 * Líneas de cheques, anticipos y tarjeta con los comprobantes de ESTE proveedor releídos
 * de la API. La planilla es una copia que se actualiza cada tanto: si contabilidad
 * modifica un comprobante antiguo (p. ej. cambia el documento al que aplica un anticipo),
 * la planilla sigue con la versión vieja. Releyendo los comprobantes donde sale el
 * proveedor se ve el cambio al tiro. Si no hay planilla, todo ya viene de la API.
 */
async function lineasActualizadas(rut: string, base?: BaseContable): Promise<LineaCheque[]> {
  const todas = await lineasDeCheques(base);
  if (!base) return todas;
  const comps = new Map<string, string>(); // comp → fecha
  for (const l of todas) if (rutNorm(l.rut) === rutNorm(rut) && l.fecha < base.hasta) comps.set(l.comp, l.fecha);
  const aLeer = Array.from(comps.entries()).sort((a, b) => b[1].localeCompare(a[1])).slice(0, 150);
  if (aLeer.length === 0) return todas;
  const frescas: LineaCheque[] = [];
  const leidos = new Set<string>();
  for (let i = 0; i < aLeer.length; i += 8) {
    await Promise.all(
      aLeer.slice(i, i + 8).map(async ([comp, fecha]) => {
        const [tipo, numero] = comp.split("|");
        try {
          const v = await conReintento(() =>
            llamar<{ header?: { voucherType?: string; number?: number; date?: string } | null; detail?: DetalleVoucher }>(
              `/api/Accounting/GetVoucher?VoucherType=${encodeURIComponent(tipo)}&Number=${numero}&FiscalYear=${fecha.slice(0, 4)}&Isopening=false`
            )
          );
          if (!v.header) return;
          frescas.push(...lineasDeVoucher({ voucherType: v.header.voucherType ?? tipo, number: v.header.number ?? Number(numero), date: v.header.date ?? fecha }, v.detail));
          leidos.add(comp);
        } catch {
          // si no se puede releer, queda la versión de la planilla
        }
      })
    );
  }
  return [...todas.filter((l) => !leidos.has(l.comp)), ...frescas];
}

function lineasDeCheques(base?: BaseContable): Promise<LineaCheque[]> {
  const clave = base ? `base:${base.hasta}:${base.lineas.length}` : "api";
  if (memoCheques && memoCheques.clave === clave && Date.now() - memoCheques.ts < 5 * 60_000) return memoCheques.datos;
  const datos = (async () => {
    const dia = (delta: number) => new Date(Date.now() + delta * 864e5).toISOString().slice(0, 10);
    const lineasDe = async (tipo: string, desde: string) => {
      type Cab = { voucherType: string; number: number; fiscalYear: number; date?: string };
      const cabs: Cab[] = [];
      for (let p = 0; p < 20; p++) {
        const r = await conReintento(() => llamar<{ items?: Cab[] }>(
          `/api/Accounting/GetVoucherList?VoucherType=${encodeURIComponent(tipo)}&FromDate=${desde}&ToDate=${dia(1)}&ItemsPerPage=100&Page=${p}`
        ));
        cabs.push(...(r.items ?? []));
        if ((r.items?.length ?? 0) < 100) break;
      }
      const out: LineaCheque[] = [];
      for (let i = 0; i < cabs.length; i += 8) {
        const lote = await Promise.all(
          cabs.slice(i, i + 8).map((c) =>
            conReintento(() => llamar<{
              detail?: {
                accountCode?: string;
                fileId?: string;
                debit?: number;
                credit?: number;
                documentType?: string;
                documentNumber?: string | number;
                documentExpirationDate?: string | null;
              }[];
            }>(
              `/api/Accounting/GetVoucher?VoucherType=${encodeURIComponent(c.voucherType)}&Number=${c.number}&FiscalYear=${c.fiscalYear}&Isopening=false`
            ))
          )
        );
        for (const [k, v] of lote.entries()) {
          out.push(...lineasDeVoucher(cabs[i + k], v.detail));
        }
      }
      return out;
    };
    // Los cheques salen hasta 5 meses antes de su último vencimiento.
    if (base) {
      // La planilla trae todo hasta `hasta`; la API completa solo los últimos días (con 2 de traslape).
      const desde = new Date(new Date(`${base.hasta}T00:00:00Z`).getTime() - 2 * 864e5).toISOString().slice(0, 10);
      const nuevas = (
        await Promise.all(TIPOS_CON_ANTICIPO.map((t) => lineasDe(t, desde)))
      ).flat();
      const nuevosComp = new Set(nuevas.map((l) => l.comp));
      // Un comprobante que ya vino por la API reemplaza al de la planilla.
      return [...base.lineas.filter((l) => !nuevosComp.has(l.comp) && l.fecha < desde), ...nuevas];
    }
    // Los EGRESO y TRASPASO se leen desde el 1 de enero porque también traen los anticipos
    // a proveedores; para los cheques solo cuentan los EGRESO de los últimos 30 días.
    const inicioAnio = `${new Date().getFullYear()}-01-01`;
    const [emitidos, ...otros] = await Promise.all([
      lineasDe("Cheque por pagar", dia(-240)),
      ...TIPOS_CON_ANTICIPO.filter((t) => t !== "Cheque por pagar").map((t) => lineasDe(t, inicioAnio)),
    ]);
    return [...emitidos, ...otros.flat()];
  })();
  memoCheques = { ts: Date.now(), clave, datos };
  datos.catch(() => {
    if (memoCheques?.datos === datos) memoCheques = null;
  });
  return datos;
}

/**
 * Cheques emitidos a un proveedor que aún no se cobran (lo que contabilidad ve en
 * «Cheques por pagar» por ficha): neto de cobros, con vencimiento desde hoy − 30 días.
 */
async function chequesPendientesProveedor(rut: string, lineas: LineaCheque[]): Promise<DocPendienteProveedor[]> {
  const rn = (s: string) => s.replace(/[.\s]/g, "").replace(/^0+/, "").toLowerCase();
  const corte = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
  const porCheque = new Map<string, { tipo: string; numero: string; neto: number; vence: string }>();
  for (const l of lineas) {
    if (rn(l.rut) !== rn(rut) || l.cuenta !== CUENTA_CHEQUES_POR_PAGAR) continue;
    if (l.origen === "TRASPASO" || (l.origen === "EGRESO" && l.fecha < corte)) continue;
    const clave = `${l.tipo}|${l.numero}`;
    const c = porCheque.get(clave) ?? { tipo: l.tipo, numero: l.numero, neto: 0, vence: "" };
    c.neto += l.neto;
    if (l.vence) c.vence = l.vence;
    porCheque.set(clave, c);
  }
  return Array.from(porCheque.values())
    .filter((c) => c.neto > 0.5 && (!c.vence || c.vence >= corte))
    .map((c) => ({
      cuenta: CUENTA_CHEQUES_POR_PAGAR,
      tipo: c.tipo,
      numero: c.numero,
      monto: c.neto,
      vence: c.vence,
      esCheque: true,
    }))
    .sort((a, b) => a.vence.localeCompare(b.vence));
}

/**
 * Cuotas de tarjeta de crédito por pagar a un proveedor (cuenta «Tarjeta Visa Empresa», por
 * ficha): cada compra pagada con tarjeta (Pago_Con_TC) deja una partida por cuota, que se
 * salda cuando se paga la tarjeta (EGRESO / TRASPASO). Saldo neto por cuota; solo las que
 * aún tienen saldo a favor de la tarjeta.
 */
async function tarjetaPendienteProveedor(rut: string, lineas: LineaCheque[]): Promise<DocPendienteProveedor[]> {
  const rn = (s: string) => s.replace(/[.\s]/g, "").replace(/^0+/, "").toLowerCase();
  const porCuota = new Map<string, { tipo: string; numero: string; neto: number; vence: string }>();
  for (const l of lineas) {
    if (rn(l.rut) !== rn(rut) || l.cuenta !== CUENTA_TARJETA) continue;
    const clave = `${l.tipo}|${l.numero}`;
    const c = porCuota.get(clave) ?? { tipo: l.tipo, numero: l.numero, neto: 0, vence: "" };
    c.neto += l.neto;
    if (l.vence) c.vence = l.vence;
    porCuota.set(clave, c);
  }
  return Array.from(porCuota.values())
    .filter((c) => c.neto > 0.5)
    .map((c) => ({ cuenta: CUENTA_TARJETA, tipo: c.tipo, numero: c.numero, monto: c.neto, vence: c.vence, esCheque: false, esTarjeta: true }))
    .sort((a, b) => a.vence.localeCompare(b.vence));
}

/**
 * Anticipos a un proveedor sin aplicar (cuenta «Anticipo a proveedores», por ficha): lo que
 * se le pagó por adelantado menos lo ya imputado a sus facturas. Sale de los comprobantes
 * EGRESO y TRASPASO del año en curso (lo anterior al 1 de enero no se lee).
 */
async function anticiposProveedor(
  rut: string,
  lineas: LineaCheque[]
): Promise<{ total: number; detalle: AnticipoDoc[]; aplicados: AnticipoAplicado[] }> {
  const rn = (s: string) => s.replace(/[.\s]/g, "").replace(/^0+/, "").toLowerCase();
  type Acum = AnticipoDoc & { pagado: number; aplicadoEn: string; fechaAplicacion: string };
  const porDoc = new Map<string, Acum>();
  for (const l of lineas) {
    if (l.cuenta !== CUENTA_ANTICIPOS || rn(l.rut) !== rn(rut)) continue;
    const clave = `${l.tipo}|${l.numero}`;
    const d = porDoc.get(clave) ?? { tipo: l.tipo, numero: l.numero, monto: 0, comprobante: "", fecha: "", pagado: 0, aplicadoEn: "", fechaAplicacion: "" };
    d.monto -= l.neto; // debe − haber: positivo = anticipo sin aplicar
    // El comprobante que pagó el anticipo (el que carga la cuenta) es el más reciente con debe.
    if (l.neto < 0) {
      d.pagado -= l.neto;
      if (l.fecha >= d.fecha) {
        d.comprobante = l.comp.replace("|", " ");
        d.fecha = l.fecha;
      }
    } else if (l.neto > 0 && l.fecha >= d.fechaAplicacion) {
      // El que lo aplicó (abona la cuenta) es el más reciente con haber.
      d.aplicadoEn = l.comp.replace("|", " ");
      d.fechaAplicacion = l.fecha;
    }
    porDoc.set(clave, d);
  }
  const todos = Array.from(porDoc.values());
  const detalle: AnticipoDoc[] = todos
    .filter((d) => Math.abs(d.monto) > 0.5)
    .map(({ tipo, numero, monto, comprobante, fecha }) => ({ tipo, numero, monto, comprobante, fecha }))
    .sort((x, y) => x.fecha.localeCompare(y.fecha));
  const aplicados: AnticipoAplicado[] = todos
    .filter((d) => Math.abs(d.monto) <= 0.5 && d.pagado > 0.5 && d.aplicadoEn)
    .map((d) => ({ tipo: d.tipo, numero: d.numero, monto: d.pagado, comprobante: d.comprobante, fecha: d.fecha, aplicadoEn: d.aplicadoEn, fechaAplicacion: d.fechaAplicacion }))
    .sort((x, y) => y.fechaAplicacion.localeCompare(x.fechaAplicacion));
  return { total: detalle.reduce((a, d) => a + d.monto, 0), detalle, aplicados };
}

/**
 * Cuánto de la línea de un proveedor está comprometido: OC vivas sin facturar,
 * facturas pendientes de pago y cheques pendientes (cuenta «Cheques por pagar»).
 * Cada parte falla por separado y se informa en `avisos`.
 */
export async function lineaDeProveedor(
  rut: string,
  nombresCentro: Map<string, string> = new Map(),
  base?: BaseContable
): Promise<LineaProveedor> {
  const res: LineaProveedor = {
    rut,
    ocsSinConsumir: null,
    facturasPendientes: null,
    chequesPendientes: null,
    tarjetaPendiente: null,
    anticipos: null,
    anticiposDetalle: [],
    anticiposAplicados: [],
    ocs: [],
    documentos: [],
    condicionPago: "",
    avisos: [],
  };

  let docsTarjeta: DocPendienteProveedor[] = [];
  const lineasProv = lineasActualizadas(rut, base);
  lineasProv.catch(() => {}); // el error se informa en cada parte que la usa
  const ocDeFactura = new Map<string, string>();
  const centroDeOC = new Map<string, string>();
  await Promise.all([
    (async () => {
      try {
        // Las partidas de la cuenta de cheques que trae este endpoint no sirven (mezclan
        // cheques de 2025 mal tipificados como FCA): los cheques salen de los comprobantes.
        const facturas = (await documentosPendientesProveedor(rut)).filter((d) => !d.esCheque);
        res.facturasPendientes = facturas.reduce((a, d) => a + d.monto, 0);
        res.documentos = [...facturas, ...res.documentos.filter((d) => d.esCheque)];
      } catch (e) {
        res.avisos.push(`Facturas pendientes: ${e instanceof Error ? e.message : "error de Defontana"}`);
      }
    })(),
    (async () => {
      try {
        const lineas = await lineasProv;
        const cheques = await chequesPendientesProveedor(rut, lineas);
        res.chequesPendientes = cheques.reduce((a, d) => a + d.monto, 0);
        const ant = await anticiposProveedor(rut, lineas);
        res.anticipos = ant.total;
        res.anticiposDetalle = ant.detalle;
        res.anticiposAplicados = ant.aplicados;
        res.documentos = [...res.documentos.filter((d) => !d.esCheque), ...cheques];
      } catch (e) {
        res.avisos.push(`Cheques por pagar: ${e instanceof Error ? e.message : "error de Defontana"}`);
      }
    })(),
    (async () => {
      try {
        docsTarjeta = await tarjetaPendienteProveedor(rut, await lineasProv);
        res.tarjetaPendiente = docsTarjeta.reduce((a, d) => a + d.monto, 0);
      } catch (e) {
        res.avisos.push(`Tarjeta de crédito: ${e instanceof Error ? e.message : "error de Defontana"}`);
      }
    })(),
    (async () => {
      try {
        const hoy = new Date();
        const desde = new Date(hoy.getTime() - 365 * 864e5).toISOString().slice(0, 10);
        const hasta = hoy.toISOString().slice(0, 10);
        const todas: { number: number; status: string; totalLocalCurrency: string; paymentCondition?: string; emissionDate?: string; businessCenterId?: string }[] = [];
        for (let pagina = 0; pagina < 6; pagina++) {
          const r = await llamar<{
            success: boolean;
            message?: string | null;
            data?: { number: number; status: string; totalLocalCurrency: string; paymentCondition?: string; emissionDate?: string; businessCenterId?: string }[];
          }>(
            `/api/PurchaseOrder/List?FromDate=${desde}&ToDate=${hasta}&ItemsPerPage=100&Page=${pagina}&Status=0&ProviderNameOrLegalCode=${encodeURIComponent(rut.replace(/\./g, ""))}`
          );
          if (!r.success) throw new Error(r.message || "No se pudieron leer las OC.");
          todas.push(...(r.data ?? []));
          if ((r.data?.length ?? 0) < 100) break;
        }
        const cuentas = new Map<string, number>();
        for (const o of todas) {
          const c = (o.paymentCondition ?? "").trim();
          if (c) cuentas.set(c, (cuentas.get(c) ?? 0) + 1);
        }
        res.condicionPago = Array.from(cuentas.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";

        const esViva = (st: string) => ESTADOS_OC_VIVAS.includes((st ?? "").trim().toLowerCase());
        // Se leen los documentos de todas las OC (salvo las Ingresadas, que aún no se facturan):
        // sirven para lo facturado de las vivas y para saber a qué OC pertenece cada factura.
        const aLeer = todas.filter((o) => (o.status ?? "").trim().toLowerCase() !== "ingresado");
        const ocs: OCSinConsumir[] = [];
        let fallaron = 0;
        for (let i = 0; i < aLeer.length; i += 8) {
          const lote = await Promise.all(
            aLeer.slice(i, i + 8).map(async (o) => {
              try {
                const d = await llamar<{ documents?: { documentType?: string; documentNumber?: number | string; total?: number | string }[] }>(
                  `/api/Purchase/GetPurchaseDocumentsByOrder?PurchaseOrderNumber=${o.number}`
                );
                for (const x of d.documents ?? []) {
                  const n = String(x.documentNumber ?? "").replace(/\.0$/, "");
                  if (n && !/^NC|nota de cr/i.test(x.documentType ?? "")) {
                    const previo = ocDeFactura.get(n);
                    ocDeFactura.set(n, previo && !previo.split(", ").includes(String(o.number)) ? `${previo}, ${o.number}` : previo ?? String(o.number));
                  }
                }
                const codCentro = (o.businessCenterId ?? "").trim();
                centroDeOC.set(String(o.number), nombresCentro.get(codCentro) ?? codCentro);
                if (!esViva(o.status)) return null;
                const facturado = (d.documents ?? []).reduce((a, x) => {
                  const t = Math.abs(Number(x.total) || 0);
                  return a + (/^NC|nota de cr/i.test(x.documentType ?? "") ? -t : t);
                }, 0);
                const total = soloEnteros(o.totalLocalCurrency);
                const cod = (o.businessCenterId ?? "").trim();
                return { numero: o.number, fecha: (o.emissionDate ?? "").slice(0, 10), centro: nombresCentro.get(cod) ?? cod, estado: o.status, total, facturado, pendiente: Math.max(0, total - facturado) };
              } catch {
                if (esViva(o.status)) fallaron++;
                return null;
              }
            })
          );
          for (const x of lote) if (x) ocs.push(x);
        }
        if (fallaron > 0) res.avisos.push(`OC sin consumir: no pude leer las facturas de ${fallaron} OC; el total puede estar sobrestimado.`);
        res.ocs = ocs.filter((o) => o.pendiente > 0).sort((a, b) => b.numero - a.numero);
        res.ocsSinConsumir = res.ocs.reduce((a, o) => a + o.pendiente, 0);
      } catch (e) {
        res.avisos.push(`OC sin consumir: ${e instanceof Error ? e.message : "error de Defontana"}`);
      }
    })(),
  ]);
  res.documentos.push(...docsTarjeta);
  // Las NC no vienen enlazadas a la OC: se toma la que nombran (ver ocDeNotaCredito),
  // solo si es una OC de este proveedor.
  const ocDeNC = new Map<string, string>();
  await Promise.all(
    res.documentos
      .filter((d) => !d.esCheque && !d.esTarjeta && /^NC/i.test(d.tipo))
      .map(async (d) => {
        const oc = await ocDeNotaCredito(rut, d.tipo, d.numero).catch(() => "");
        if (centroDeOC.has(oc)) ocDeNC.set(d.numero, oc);
      })
  );
  for (const d of res.documentos) {
    if (d.esCheque || d.esTarjeta) continue;
    // Una factura y una NC pueden repetir número: cada una busca en su propio mapa.
    d.oc = /^NC/i.test(d.tipo) ? ocDeNC.get(d.numero) : ocDeFactura.get(d.numero);
    const centros = (d.oc ?? "").split(", ").map((n) => centroDeOC.get(n)).filter((c): c is string => !!c);
    d.centro = Array.from(new Set(centros)).join(", ") || undefined;
  }
  return res;
}

export type OCPorEstado = { estado: string; cantidad: number; total: number };

/**
 * OC emitidas en el año en curso a un proveedor, sumadas por estado. «Aprobado» se separa
 * según quién aprobó: AC = comercialmente, AF = financieramente (eso solo lo trae el detalle).
 */
export async function ocPorEstadoProveedor(rut: string): Promise<OCPorEstado[]> {
  const hoy = new Date().toLocaleDateString("en-CA", { timeZone: "America/Santiago" });
  const todas: { number: number; status: string; totalLocalCurrency: string }[] = [];
  for (let pagina = 0; pagina < 20; pagina++) {
    const r = await llamar<{ success: boolean; message?: string | null; data?: typeof todas }>(
      `/api/PurchaseOrder/List?FromDate=${hoy.slice(0, 4)}-01-01&ToDate=${hoy}&ItemsPerPage=100&Page=${pagina}&Status=0&ProviderNameOrLegalCode=${encodeURIComponent(rut.replace(/\./g, ""))}`
    );
    if (!r.success) throw new Error(r.message || "No se pudieron leer las OC.");
    todas.push(...(r.data ?? []));
    if ((r.data?.length ?? 0) < 100) break;
  }

  const comerciales = new Set<number>();
  const aprobadas = todas.filter((o) => (o.status ?? "").trim().toLowerCase() === "aprobado");
  for (let i = 0; i < aprobadas.length; i += 8) {
    await Promise.all(
      aprobadas.slice(i, i + 8).map(async (o) => {
        const d = await llamar<{ purchaseOrderData?: { approveState?: string } }>(`/api/PurchaseOrder/Get?Number=${o.number}`);
        if (d.purchaseOrderData?.approveState === "AC") comerciales.add(o.number);
      })
    );
  }

  const porEstado = new Map<string, OCPorEstado>();
  for (const o of todas) {
    const estado = comerciales.has(o.number) ? "Aprobado comercialmente" : (o.status ?? "").trim() || "Sin estado";
    const e = porEstado.get(estado) ?? { estado, cantidad: 0, total: 0 };
    e.cantidad++;
    e.total += soloEnteros(o.totalLocalCurrency);
    porEstado.set(estado, e);
  }
  return Array.from(porEstado.values()).sort((a, b) => a.estado.localeCompare(b.estado, "es"));
}

export type OCProveedorLista = { numero: number; fecha: string; estado: string; centro: string; total: number; comentario: string; condicionPago: string };

/** OC de un proveedor emitidas en un año (sin las anuladas), para elegir las de un convenio especial. */
export async function listarOCProveedor(rut: string, nombresCentro: Map<string, string>, anio: number): Promise<OCProveedorLista[]> {
  const hoy = new Date().toLocaleDateString("en-CA", { timeZone: "America/Santiago" });
  const desde = `${anio}-01-01`;
  const hasta = `${anio}-12-31` < hoy ? `${anio}-12-31` : hoy;
  type Fila = { number: number; status: string; totalLocalCurrency: string; emissionDate?: string; businessCenterId?: string; comment?: string | null; paymentCondition?: string | null };
  const todas: Fila[] = [];
  for (let pagina = 0; pagina < 10; pagina++) {
    const r = await llamar<{ success: boolean; message?: string | null; data?: Fila[] }>(
      `/api/PurchaseOrder/List?FromDate=${desde}&ToDate=${hasta}&ItemsPerPage=100&Page=${pagina}&Status=0&ProviderNameOrLegalCode=${encodeURIComponent(rut.replace(/\./g, ""))}`
    );
    if (!r.success) throw new Error(r.message || "No se pudieron leer las OC.");
    todas.push(...(r.data ?? []));
    if ((r.data?.length ?? 0) < 100) break;
  }
  return todas
    .filter((o) => (o.status ?? "").trim().toLowerCase() !== "anulado")
    .map((o) => {
      const cod = (o.businessCenterId ?? "").trim();
      return {
        numero: o.number,
        fecha: (o.emissionDate ?? "").slice(0, 10),
        estado: (o.status ?? "").trim(),
        centro: nombresCentro.get(cod) ?? cod,
        total: soloEnteros(o.totalLocalCurrency),
        comentario: (o.comment ?? "").trim(),
        condicionPago: (o.paymentCondition ?? "").trim(),
      };
    })
    .sort((a, b) => b.numero - a.numero);
}

/** Lo mismo que `LineaProveedor`, pero de una sola OC: la «línea pactada» es el monto de la OC. */
export type PagoCuota = {
  /** Comprobante del pago (tipo y N°); vacíos si es un pago reciente que la planilla aún no trae. */
  tipo: string;
  numero: string;
  fecha: string;
  monto: number;
  reciente?: boolean;
};
export type CuotaConvenio = { vence: string; deuda: number; abonos: number; saldo: number; pagos: PagoCuota[] };
/** Una factura o nota de crédito de la OC, con sus cuotas y pagos. */
export type DocConvenio = {
  tipo: string;
  numero: string;
  esNC: boolean;
  fecha: string;
  /** Total con IVA; negativo en una nota de crédito. */
  total: number;
  cuotas: CuotaConvenio[];
  /** Lo que se debe de este documento (negativo en una NC sin aplicar). */
  saldo: number;
  nota?: string;
};
export type ResumenConvenio = {
  facturado: number;
  notasCredito: number;
  /** Facturado menos notas de crédito. */
  neto: number;
  pagado: number;
  porPagar: number;
  sinFacturar: number;
};

export type ConvenioOC = LineaProveedor & {
  oc: number;
  estado: string;
  fecha: string;
  centro: string;
  lineaPactada: number;
  docs: DocConvenio[];
  resumen: ResumenConvenio;
};

/**
 * Convenios especiales: para cada OC elegida, lo que se debe por ella. Las facturas y sus
 * anticipos se ligan por número de documento. Un cheque (o cuota de tarjeta) paga varias
 * facturas a la vez y no pertenece a una en particular: se reparte en proporción a lo que
 * cada factura aportó al comprobante que lo emitió.
 */
export async function conveniosDeProveedor(
  rut: string,
  numerosOC: number[],
  nombresCentro: Map<string, string> = new Map(),
  base?: BaseContable,
  /** Lee de la planilla contable los cargos y pagos de esos documentos (la pasa la ruta: acá no se importa código de servidor). */
  leerPartidas?: (numeros: Set<string>) => Promise<PartidaDoc[]>
): Promise<ConvenioOC[]> {
  const rn = (s: string) => s.replace(/[.\s]/g, "").replace(/^0+/, "").toLowerCase();
  const lineasP = lineasActualizadas(rut, base);
  lineasP.catch(() => {});
  const avisosComunes: string[] = [];

  // Los datos de cada OC salen del listado de su año de emisión (se busca solo el de los años que hacen falta).
  const aniosDeOC = await Promise.all(
    numerosOC.map((n) =>
      llamar<{ purchaseOrderData?: { emissionDate?: string } }>(`/api/PurchaseOrder/Get?Number=${n}`)
        .then((r) => Number((r.purchaseOrderData?.emissionDate ?? "").slice(0, 4)) || 0)
        .catch(() => 0)
    )
  );
  const anios = Array.from(new Set(aniosDeOC.filter((a) => a > 0)));
  const [lista, pendientes] = await Promise.all([
    Promise.all(
      anios.map((a) =>
        listarOCProveedor(rut, nombresCentro, a).catch((e) => {
          avisosComunes.push(`OC ${a}: ${e instanceof Error ? e.message : "error de Defontana"}`);
          return [] as OCProveedorLista[];
        })
      )
    ).then((ls) => ls.flat()),
    documentosPendientesProveedor(rut)
      .then((d) => d.filter((x) => !x.esCheque))
      .catch((e) => {
        avisosComunes.push(`Facturas pendientes: ${e instanceof Error ? e.message : "error de Defontana"}`);
        return null;
      }),
  ]);

  // Facturas, NC y OC de cada convenio.
  const porOC = await Promise.all(
    numerosOC.map(async (n) => {
      try {
        const d = await llamar<{ documents?: DocDeOC[] }>(`/api/Purchase/GetPurchaseDocumentsByOrder?PurchaseOrderNumber=${n}`).then((r) => ({
          documents: r.documents ?? [],
          completo: true,
        }));
        const facturas = new Set<string>();
        const nc = new Set<string>();
        let facturado = 0;
        for (const x of d.documents ?? []) {
          const num = String(x.documentNumber ?? "").replace(/\.0$/, "");
          const esNC = /^NC|nota de cr/i.test(x.documentType ?? "");
          (esNC ? nc : facturas).add(num);
          const t = Math.abs(Number(x.total) || 0);
          facturado += esNC ? -t : t;
        }
        return { n, facturas, nc, facturado, docs: d.documents, error: "" };
      } catch (e) {
        return { n, facturas: new Set<string>(), nc: new Set<string>(), facturado: 0, docs: [] as DocDeOC[], error: e instanceof Error ? e.message : "error de Defontana" };
      }
    })
  );

  // NC pendientes que no vienen enlazadas: se ubica su OC por el comentario.
  const ocDeNC = new Map<string, string>();
  await Promise.all(
    (pendientes ?? [])
      .filter((d) => /^NC/i.test(d.tipo))
      .map(async (d) => {
        const oc = await ocDeNotaCredito(rut, d.tipo, d.numero).catch(() => "");
        if (oc) ocDeNC.set(d.numero, oc);
      })
  );

  // Cheques, tarjeta y anticipos del proveedor (con el comprobante que emitió cada cheque / cuota).
  let cheques: DocPendienteProveedor[] = [];
  let tarjeta: DocPendienteProveedor[] = [];
  let anticipos: AnticipoDoc[] = [];
  const emisor = new Map<string, { comp: string; fecha: string }>();
  let lineasOk = true;
  try {
    const lineas = await lineasP;
    cheques = await chequesPendientesProveedor(rut, lineas);
    tarjeta = await tarjetaPendienteProveedor(rut, lineas);
    anticipos = (await anticiposProveedor(rut, lineas)).detalle;
    for (const l of lineas) {
      if (rn(l.rut) !== rn(rut) || l.neto <= 0) continue;
      const emite = (l.cuenta === CUENTA_CHEQUES_POR_PAGAR && l.origen === "Cheque por pagar") || (l.cuenta === CUENTA_TARJETA && l.origen === "Pago_Con_TC");
      if (emite) emisor.set(`${l.cuenta}|${l.tipo}|${l.numero}`, { comp: l.comp, fecha: l.fecha });
    }
  } catch (e) {
    lineasOk = false;
    avisosComunes.push(`Cheques, tarjeta y anticipos: ${e instanceof Error ? e.message : "error de Defontana"}`);
  }

  // Facturas que pagó cada comprobante emisor (solo los de cheques y cuotas aún pendientes).
  const comps = new Map<string, string>();
  for (const c of cheques) {
    const e = emisor.get(`${CUENTA_CHEQUES_POR_PAGAR}|${c.tipo}|${c.numero}`);
    if (e) comps.set(e.comp, e.fecha);
  }
  for (const c of tarjeta) {
    const e = emisor.get(`${CUENTA_TARJETA}|${c.tipo}|${c.numero}`);
    if (e) comps.set(e.comp, e.fecha);
  }
  const pagaFacturas = new Map<string, { porFactura: Map<string, number>; total: number }>();
  const lista8 = Array.from(comps.entries());
  for (let i = 0; i < lista8.length; i += 8) {
    await Promise.all(
      lista8.slice(i, i + 8).map(async ([comp, fecha]) => {
        const [tipo, numero] = comp.split("|");
        try {
          const v = await conReintento(() =>
            llamar<{ detail?: DetalleVoucher }>(
              `/api/Accounting/GetVoucher?VoucherType=${encodeURIComponent(tipo)}&Number=${numero}&FiscalYear=${fecha.slice(0, 4)}&Isopening=false`
            )
          );
          const porFactura = new Map<string, number>();
          let total = 0;
          for (const l of v.detail ?? []) {
            const cta = l.accountCode ?? "";
            if (cta === CUENTA_CHEQUES_POR_PAGAR || cta === CUENTA_TARJETA || cta === CUENTA_ANTICIPOS) continue;
            const monto = Number(l.debit) || 0;
            const num = String(l.documentNumber ?? "").replace(/\.0$/, "");
            if (monto <= 0 || !num || num === "0" || rn(l.fileId ?? "") !== rn(rut)) continue;
            porFactura.set(num, (porFactura.get(num) ?? 0) + monto);
            total += monto;
          }
          pagaFacturas.set(comp, { porFactura, total });
        } catch {
          // sin ese comprobante no se puede repartir: se avisa más abajo
        }
      })
    );
  }

  // Cargos y pagos de cada documento, de la planilla contable (comprobante por comprobante).
  let partidas: PartidaDoc[] = [];
  try {
    const todos = new Set<string>();
    for (const o of porOC) for (const x of o.docs) todos.add(String(x.documentNumber ?? "").replace(/\.0$/, ""));
    for (const d of pendientes ?? []) todos.add(d.numero);
    if (todos.size > 0 && leerPartidas) partidas = await leerPartidas(todos);
  } catch (e) {
    avisosComunes.push(`Pagos de las facturas: ${e instanceof Error ? e.message : "no se pudo leer la planilla contable"}`);
  }

  const hoyOC = (estado: string) => ESTADOS_OC_VIVAS.includes(estado.trim().toLowerCase());
  return porOC.map(({ n, facturas, nc, facturado, docs: docsOC, error }) => {
    const meta = lista.find((o) => o.numero === n);
    const total = meta?.total ?? 0;
    const r: ConvenioOC = {
      rut,
      oc: n,
      estado: meta?.estado ?? "",
      fecha: meta?.fecha ?? "",
      centro: meta?.centro ?? "",
      lineaPactada: total,
      ocsSinConsumir: null,
      facturasPendientes: null,
      chequesPendientes: lineasOk ? 0 : null,
      tarjetaPendiente: lineasOk ? 0 : null,
      anticipos: lineasOk ? 0 : null,
      anticiposDetalle: [],
      anticiposAplicados: [],
      ocs: [],
      documentos: [],
      condicionPago: meta?.condicionPago ?? "",
      avisos: [...avisosComunes],
      docs: [],
      resumen: { facturado: 0, notasCredito: 0, neto: 0, pagado: 0, porPagar: 0, sinFacturar: 0 },
    };
    if (!meta) r.avisos.push(`No encontré la OC ${n} entre las de este proveedor.`);
    if (error) r.avisos.push(`Facturas de la OC: ${error}`);

    // Facturas por pagar de esta OC (y sus NC).
    if (pendientes) {
      const docs = pendientes
        .filter((d) => (/^NC/i.test(d.tipo) ? nc.has(d.numero) || ocDeNC.get(d.numero) === String(n) : facturas.has(d.numero)))
        .map((d) => ({ ...d, oc: String(n), centro: meta?.centro || undefined }));
      r.documentos.push(...docs);
      r.facturasPendientes = docs.reduce((a, d) => a + d.monto, 0);
    }

    // Cheques y tarjeta: la parte de cada uno que corresponde a las facturas de esta OC.
    let sinReparto = 0;
    const repartir = (docs: DocPendienteProveedor[], cuenta: string) => {
      let suma = 0;
      for (const d of docs) {
        const e = emisor.get(`${cuenta}|${d.tipo}|${d.numero}`);
        const pago = e ? pagaFacturas.get(e.comp) : undefined;
        if (!pago || pago.total <= 0) {
          sinReparto++;
          continue;
        }
        let aporte = 0;
        for (const [num, monto] of pago.porFactura) if (facturas.has(num)) aporte += monto;
        const parte = d.monto * (aporte / pago.total);
        if (parte > 0.5) {
          suma += parte;
          r.documentos.push({ ...d, monto: parte });
        }
      }
      return suma;
    };
    if (lineasOk) {
      r.chequesPendientes = repartir(cheques, CUENTA_CHEQUES_POR_PAGAR);
      r.tarjetaPendiente = repartir(tarjeta, CUENTA_TARJETA);
      if (sinReparto > 0) r.avisos.push(`No pude ver qué facturas pagaron ${sinReparto} cheque(s) o cuota(s) de tarjeta; no se asignaron a esta OC.`);
      r.anticiposDetalle = anticipos.filter((a) => facturas.has(a.numero));
      r.anticipos = r.anticiposDetalle.reduce((a, d) => a + d.monto, 0);
    }

    // Todas las facturas y notas de crédito de la OC (pagadas o no), con sus cuotas y pagos.
    // Notas de crédito sin enlazar a la OC que aún tienen saldo: se agregan por la OC que nombran.
    const yaListados = new Set(docsOC.map((x) => `${esNotaCredito(x.documentType ?? "")}|${String(x.documentNumber ?? "").replace(/\.0$/, "")}`));
    const ncSueltas: DocDeOC[] = (pendientes ?? [])
      .filter((d) => /^NC/i.test(d.tipo) && ocDeNC.get(d.numero) === String(n) && !yaListados.has(`true|${d.numero}`))
      .map((d) => ({ documentType: d.tipo, documentNumber: d.numero, total: Math.abs(d.monto), emissionDate: "" }));
    r.docs = [...docsOC, ...ncSueltas]
      .map((x) => armarDocConvenio(x, partidas, pendientes))
      .sort((a, b) => (a.fecha || "").localeCompare(b.fecha || "") || a.numero.localeCompare(b.numero));
    const facts = r.docs.filter((d) => !d.esNC);
    const ncs = r.docs.filter((d) => d.esNC);
    const sumaFact = facts.reduce((a, d) => a + d.total, 0);
    const sumaNC = ncs.reduce((a, d) => a - d.total, 0);
    r.resumen = {
      facturado: sumaFact,
      notasCredito: sumaNC,
      neto: sumaFact - sumaNC,
      pagado: facts.reduce((a, d) => a + d.cuotas.reduce((x, c) => x + c.abonos, 0), 0),
      porPagar: facts.reduce((a, d) => a + d.saldo, 0) + ncs.reduce((a, d) => a + d.saldo, 0),
      sinFacturar: 0,
    };

    // Lo que de la OC aún no se factura (informativo).
    const pendienteFacturar = Math.max(0, total - facturado);
    r.ocsSinConsumir = hoyOC(r.estado) ? pendienteFacturar : 0;
    r.resumen.sinFacturar = pendienteFacturar;
    if (r.ocsSinConsumir > 0) r.ocs = [{ numero: n, fecha: r.fecha, centro: r.centro, estado: r.estado, total, facturado, pendiente: r.ocsSinConsumir }];
    return r;
  });
}

const esNotaCredito = (tipo: string) => /^NC|nota de cr/i.test(tipo ?? "");

/**
 * Cuotas de un documento con lo cargado, lo pagado y el saldo de cada una. El cargo de cada cuota
 * y los pagos salen de la planilla contable; el saldo vigente, de Defontana (si ya se pagó algo
 * que la planilla todavía no trae, se descuenta de las cuotas más antiguas como «pago reciente»).
 */
function armarDocConvenio(x: DocDeOC, partidas: PartidaDoc[], pendientes: DocPendienteProveedor[] | null): DocConvenio {
  const numero = String(x.documentNumber ?? "").replace(/\.0$/, "");
  const esNC = esNotaCredito(x.documentType ?? "");
  const lineas = partidas.filter((p) => p.numero === numero && esNotaCredito(p.tipo) === esNC);
  const tipo = lineas[0]?.tipo || (x.documentType ?? "");
  const totalAbs = Math.abs(Number(x.total) || 0);
  const vivo = (pendientes ?? []).filter((d) => d.numero === numero && /^NC/i.test(d.tipo) === esNC);
  const saldoVivo = vivo.reduce((a, d) => a + d.monto, 0);
  const base: DocConvenio = { tipo, numero, esNC, fecha: (x.emissionDate ?? "").slice(0, 10), total: esNC ? -totalAbs : totalAbs, cuotas: [], saldo: pendientes ? saldoVivo : 0 };

  const pagos = lineas
    .filter((l) => (esNC ? l.haber : l.debe) > 0.5)
    .map((l) => ({ vence: l.vence, p: { tipo: l.compTipo, numero: l.compNumero, fecha: l.fecha, monto: esNC ? l.haber : l.debe } as PagoCuota }))
    .sort((a, b) => a.p.fecha.localeCompare(b.p.fecha));
  const cuotas = new Map<string, CuotaConvenio>();
  for (const l of lineas) {
    const cargo = esNC ? l.debe : l.haber;
    if (cargo <= 0.5) continue;
    const c = cuotas.get(l.vence) ?? { vence: l.vence, deuda: 0, abonos: 0, saldo: 0, pagos: [] };
    c.deuda += cargo;
    cuotas.set(l.vence, c);
  }
  // Sin el cargo en la planilla (factura de un año anterior): se usan las cuotas vivas de Defontana.
  if (cuotas.size === 0) {
    for (const d of vivo) for (const c of d.cuotas ?? []) cuotas.set(c.vence, { vence: c.vence, deuda: Math.abs(c.deuda), abonos: Math.abs(c.abonos), saldo: 0, pagos: [] });
  }
  const lista = Array.from(cuotas.values()).sort((a, b) => a.vence.localeCompare(b.vence));
  if (lista.length === 0) {
    base.nota = "Sin detalle de cuotas en la planilla contable.";
    return base;
  }
  // Aplica un monto a la cuota de ese vencimiento y, si sobra, a las siguientes con deuda.
  const aplicar = (monto: number, pago: PagoCuota, vence?: string) => {
    let resto = monto;
    const orden = [...lista.filter((c) => c.vence === vence), ...lista.filter((c) => c.vence !== vence)];
    for (const c of orden) {
      const libre = c.deuda - c.abonos;
      if (libre <= 0.5 || resto <= 0.5) continue;
      const parte = Math.min(libre, resto);
      c.abonos += parte;
      c.pagos.push({ ...pago, monto: parte });
      resto -= parte;
    }
  };
  for (const c of lista) c.abonos = 0;
  for (const { vence, p } of pagos) aplicar(p.monto, p, vence);
  const saldoPlanilla = lista.reduce((a, c) => a + (c.deuda - c.abonos), 0);
  const objetivo = esNC ? -saldoVivo : saldoVivo;
  if (pendientes && objetivo < saldoPlanilla - 1) aplicar(saldoPlanilla - objetivo, { tipo: "", numero: "", fecha: "", monto: saldoPlanilla - objetivo, reciente: true });
  else if (pendientes && objetivo > saldoPlanilla + 1) base.nota = "Defontana muestra un saldo mayor que la planilla contable: conviene revisar el documento.";
  for (const c of lista) c.saldo = c.deuda - c.abonos;
  base.cuotas = lista;
  return base;
}

/**
 * Neto (afecto + exento) de una factura de compra ligada a la OC, tal como la
 * registró contabilidad en Defontana. Sirve para que un ingreso a costo directo
 * no cargue a la obra más de lo que dice la factura.
 *   - null  : no se pudo consultar (Defontana caído, etc.): el control se omite.
 *   - { encontrada: false } : la factura aún no está ligada a esa OC.
 */
export async function netoFacturaDeOC(
  numeroOC: number,
  facturaNumero: number
): Promise<{ encontrada: false } | { encontrada: true; neto: number; tipo: string } | null> {
  try {
    const d = await llamar<{ documents?: DocDeOC[] }>(
      `/api/Purchase/GetPurchaseDocumentsByOrder?PurchaseOrderNumber=${numeroOC}`
    );
    const doc = (d.documents ?? []).find(
      (x) => String(x.documentNumber ?? "").replace(/\.0$/, "") === String(facturaNumero)
    );
    if (!doc || !doc.documentType || !doc.provider) return { encontrada: false };
    const g = await llamar<{
      data?: { amountBeforeTaxes?: number | string; amountExempt?: number | string } | null;
    }>(
      `/api/Purchase/Get?Provider=${encodeURIComponent(doc.provider)}&DocumentType=${encodeURIComponent(doc.documentType)}&Number=${facturaNumero}`
    );
    if (!g.data) return null;
    const neto = (Number(g.data.amountBeforeTaxes) || 0) + (Number(g.data.amountExempt) || 0);
    return neto > 0 ? { encontrada: true, neto, tipo: doc.documentType } : null;
  } catch {
    return null;
  }
}

/**
 * ¿Ya se ingresó esta misma compra? Busca, entre los PE y PE_CD vigentes de los
 * últimos `dias`, uno con el mismo monto total (±$1) y los mismos artículos y
 * cantidades. Atrapa el doble ingreso aunque el primero se haya hecho con OC, sin
 * OC, con otra referencia o a mano en el ERP (los casos de las guías repetidas de
 * nov-2026). null si no hay coincidencia o si Defontana no responde.
 */
export async function buscarIngresoDuplicado(
  lineas: { articleId: string; cantidad: number }[],
  total: number,
  dias = 45
): Promise<{ tipo: string; folio: number; fecha: string } | null> {
  const firma = (ls: { articleId: string; cantidad: number }[]) => {
    const m = new Map<string, number>();
    for (const l of ls) m.set(l.articleId, (m.get(l.articleId) ?? 0) + l.cantidad);
    return [...m.entries()].sort().map(([a, c]) => `${a}:${Math.round(c * 1000)}`).join("|");
  };
  const buscada = firma(lineas);
  try {
    const hoy = new Date();
    const desde = new Date(hoy.getTime() - dias * 864e5).toISOString().slice(0, 10);
    const hasta = hoy.toISOString().slice(0, 10);
    const candidatos: { tipo: string; folio: number; fecha: string; anio: string }[] = [];
    for (let pagina = 0; pagina < 15; pagina++) {
      const r = await llamar<{
        data?: {
          recordsTotal?: number;
          data?: {
            folio?: number | string;
            date?: string;
            documentTypeId?: string;
            total?: number | string;
            status?: string;
            fiscalYear?: number | string;
          }[];
        };
      }>("/api/Inventory/List", {
        method: "POST",
        body: {
          itemsPerPage: 100,
          pageNumber: pagina,
          documentName: null,
          documentNumber: null,
          startDate: desde,
          finishDate: hasta,
        },
      });
      const filas = r.data?.data ?? [];
      for (const f of filas) {
        const tipo = f.documentTypeId ?? "";
        if ((tipo !== "PE" && tipo !== "PE_CD") || f.status !== "A") continue;
        if (Math.abs((Number(f.total) || 0) - total) > 1) continue;
        candidatos.push({
          tipo,
          folio: Number(f.folio),
          fecha: f.date ?? "",
          anio: String(f.fiscalYear ?? (f.date ?? "").slice(0, 4)),
        });
      }
      if (filas.length === 0 || (pagina + 1) * 100 >= (r.data?.recordsTotal ?? 0)) break;
    }
    for (const c of candidatos.slice(0, 10)) {
      const d = await llamar<{
        stockLoadOutputData?: { details?: { articleId?: string; count?: number }[] } | null;
      }>(
        `/api/Inventory/GetDocument?DocumentTypeId=${encodeURIComponent(c.tipo)}&Folio=${c.folio}&FiscalYear=${encodeURIComponent(c.anio)}`
      ).catch(() => null);
      const det = d?.stockLoadOutputData?.details ?? [];
      const f = firma(det.map((x) => ({ articleId: x.articleId ?? "", cantidad: Number(x.count) || 0 })));
      if (det.length > 0 && f === buscada) return { tipo: c.tipo, folio: c.folio, fecha: c.fecha };
    }
  } catch {
    return null;
  }
  return null;
}

export type FacturaProveedor = {
  /** documentTypeId de Defontana (FCA, FCE…): hace falta para pedir su detalle. */
  tipo: string;
  numero: number;
  /** "YYYY-MM-DD" de emisión; "" si solo se conoce por lo que se debe. */
  fecha: string;
  /** Total con IVA; 0 si solo se conoce por lo que se debe. */
  total: number;
  /** Saldo por pagar (0 = pagada). */
  saldo: number;
  /** Próximo vencimiento con saldo; "" si está pagada. */
  vence: string;
  /** N° de la OC a la que está ligada la factura en Defontana; "" si no lo está. */
  oc: string;
};

const cacheFacturasProv = new Map<string, { ts: number; v: FacturaProveedor[] }>();

const normalizaRut = (r: string) => r.replace(/[.\s]/g, "").toUpperCase();

/**
 * Facturas de compra (sin notas de crédito) de un proveedor, para elegir la
 * correcta al ingresar un PE_CD. Dos fuentes, ambas filtradas por proveedor
 * (Purchase/List no filtra por proveedor y tarda más de un minuto por trimestre):
 *  - las pendientes de pago (Accounting/GetPurchaseDocumentsToPay), y
 *  - las ligadas a las OC del proveedor de los últimos `dias` (ya pagadas o no).
 * Caché de 2 min. Lanza error si Defontana no responde, para no confundir
 * «sin facturas» con «caído».
 */
export async function facturasDeProveedor(rut: string, dias = 150): Promise<FacturaProveedor[]> {
  const clave = normalizaRut(rut);
  const hit = cacheFacturasProv.get(clave);
  if (hit && Date.now() - hit.ts < 120_000) return hit.v;

  const [pendientes, ocs] = await Promise.all([
    documentosPendientesProveedor(rut),
    // PurchaseOrder/List no reconoce el RUT con puntos (devuelve 0).
    buscarOCsDeProveedor(rut.replace(/\./g, "")),
  ]);
  const limite = new Date(Date.now() - dias * 864e5).toISOString().slice(0, 10);
  const recientes = ocs.filter((o) => o.fecha >= limite).slice(0, 60);

  const porClave = new Map<string, FacturaProveedor>();
  const esFactura = (tipo: string) => !/^(NC|ND)/i.test(tipo) && !/^NOTA/i.test(tipo);
  const clavede = (tipo: string, numero: number) => `${tipo}|${numero}`;
  for (const d of pendientes) {
    const numero = Number(d.numero);
    if (!numero || d.monto <= 0.5 || !esFactura(d.tipo)) continue;
    porClave.set(clavede(d.tipo, numero), {
      tipo: d.tipo,
      numero,
      fecha: "",
      total: 0,
      saldo: d.monto,
      vence: d.vence,
      oc: "",
    });
  }
  let fallos = 0;
  for (let i = 0; i < recientes.length; i += 6) {
    const lote = await Promise.all(
      recientes.slice(i, i + 6).map(async (o) => {
        try {
          const r = await llamar<{ documents?: DocDeOC[] }>(
            `/api/Purchase/GetPurchaseDocumentsByOrder?PurchaseOrderNumber=${o.numero}`
          );
          return { oc: o.numero, docs: r.documents ?? [] };
        } catch {
          fallos++;
          return { oc: o.numero, docs: [] as DocDeOC[] };
        }
      })
    );
    for (const { oc, docs } of lote) {
      for (const x of docs) {
        const tipo = x.documentType ?? "";
        const numero = Number(String(x.documentNumber ?? "").replace(/\.0$/, ""));
        if (!tipo || !numero || !esFactura(tipo)) continue;
        if (normalizaRut(x.provider ?? "") !== clave) continue;
        const previo = porClave.get(clavede(tipo, numero));
        porClave.set(clavede(tipo, numero), {
          tipo,
          numero,
          fecha: (x.emissionDate ?? "").slice(0, 10),
          total: Number(x.total) || 0,
          saldo: previo?.saldo ?? 0,
          vence: previo?.vence ?? "",
          oc: String(oc),
        });
      }
    }
  }
  // Si casi todas las consultas fallaron, Defontana no está respondiendo.
  if (recientes.length > 0 && fallos > recientes.length / 2) {
    throw new Error("Defontana no respondió al buscar las facturas del proveedor. Reintenta.");
  }
  const v = [...porClave.values()].sort(
    (a, b) => (b.fecha || b.vence).localeCompare(a.fecha || a.vence) || b.numero - a.numero
  );
  cacheFacturasProv.set(clave, { ts: Date.now(), v });
  if (cacheFacturasProv.size > 40) cacheFacturasProv.delete(cacheFacturasProv.keys().next().value!);
  return v;
}

export type DetalleFacturaCompra = {
  neto: number;
  exento: number;
  iva: number;
  total: number;
  comentario: string;
  /** OC que la factura nombra (campo «Orden de compra» o documento de referencia); "" si ninguna. */
  ocReferenciada: string;
  lineas: { descripcion: string; cantidad: number; monto: number }[];
};

/** Detalle de una factura de compra (solo lectura, Purchase/Get). null si Defontana no la entrega. */
export async function detalleFacturaCompra(
  rut: string,
  tipo: string,
  numero: number
): Promise<DetalleFacturaCompra | null> {
  const g = await llamar<{
    data?: {
      amountBeforeTaxes?: number | string;
      amountExempt?: number | string;
      taxes?: number | string;
      amountTotal?: number | string;
      comment?: string | null;
      referenceDocumentFolio?: number | string | null;
      customFields?: { name?: string; value?: string }[] | null;
      purchaseDetails?: { comment?: string | null; nameItem?: string | null; quantity?: number; expenseAmount?: number }[] | null;
    } | null;
  }>(
    `/api/Purchase/Get?Provider=${encodeURIComponent(rut)}&DocumentType=${encodeURIComponent(tipo)}&Number=${numero}`
  );
  const d = g.data;
  if (!d) return null;
  const campo = d.customFields?.find((c) => /orden de compra/i.test(c.name ?? ""))?.value ?? "";
  const oc =
    /\d{3,6}/.exec(campo)?.[0] ??
    /\bOC[\s\-:#N°º.]*(\d{3,6})\b/i.exec(d.comment ?? "")?.[1] ??
    (d.referenceDocumentFolio ? /\d{3,6}/.exec(String(d.referenceDocumentFolio))?.[0] : undefined) ??
    "";
  return {
    neto: Number(d.amountBeforeTaxes) || 0,
    exento: Number(d.amountExempt) || 0,
    iva: Math.max(0, (Number(d.amountTotal) || 0) - (Number(d.amountBeforeTaxes) || 0) - (Number(d.amountExempt) || 0)),
    total: Number(d.amountTotal) || 0,
    comentario: (d.comment ?? "").trim(),
    ocReferenciada: oc,
    lineas: (d.purchaseDetails ?? []).map((l) => ({
      descripcion: (l.nameItem || l.comment || "").trim(),
      cantidad: Number(l.quantity) || 0,
      monto: Number(l.expenseAmount) || 0,
    })),
  };
}
