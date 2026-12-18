import { db } from "@/lib/chat";
import type { BaseContable, LineaCheque } from "@/lib/defontana";
import { readRange } from "@/lib/google-sheets";

/**
 * Planilla «Movimientos Contables» (la deja el ETL de Defontana): una fila por línea de
 * comprobante del año. De ahí salen, sin llamar a la API, las líneas de las cuentas de
 * cheques por pagar, anticipos a proveedores y tarjeta de crédito. Solo servidor (lee con la cuenta de servicio).
 */
const SHEET_POR_DEFECTO = "1IGN_SaV7zKqwMRGc21N_avA-pyWtI4sY6IxnADbU9oU";
const HOJA = "'Hoja 1'";
const CUENTAS = new Set(["2110703003", "1110405002", "2110103020"]);
const CLAVE = "base-contable:v2";
const TTL_SEGUNDOS = 30 * 60;

const num = (v: string | undefined) => {
  const n = Number((v ?? "").replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? n : 0;
};
const dia = (v: string | undefined) => {
  const d = (v ?? "").slice(0, 10);
  return d.startsWith("19") ? "" : d;
};

async function leerPlanilla(): Promise<BaseContable> {
  const id = process.env.MOVIMIENTOS_SHEET_ID || SHEET_POR_DEFECTO;
  const [a, b, c] = await Promise.all([
    readRange(id, `${HOJA}!B2:D`), // cuenta, debe, haber
    readRange(id, `${HOJA}!I2:M`), // ficha, tipo doc, serie, n° doc, vencimiento
    readRange(id, `${HOJA}!U2:Y`), // n° comprobante, tipo comprobante, año, ingreso, fecha
  ]);
  const lineas: LineaCheque[] = [];
  let hasta = "";
  for (let i = 0; i < a.length; i++) {
    const f = dia(c[i]?.[4]);
    if (f > hasta) hasta = f;
    const cuenta = a[i]?.[0] ?? "";
    if (!CUENTAS.has(cuenta)) continue;
    const origen = c[i]?.[1] ?? "";
    lineas.push({
      cuenta,
      rut: b[i]?.[0] ?? "",
      tipo: b[i]?.[1] ?? "",
      numero: String(b[i]?.[3] ?? "").replace(/\.0$/, ""),
      vence: dia(b[i]?.[4]),
      neto: num(a[i]?.[2]) - num(a[i]?.[1]),
      origen,
      fecha: f,
      comp: `${origen}|${c[i]?.[0] ?? ""}`,
    });
  }
  if (!hasta || lineas.length === 0) throw new Error("La planilla de movimientos contables vino vacía.");
  return { lineas, hasta };
}

/** Líneas base desde la planilla (en caché 30 min). Lanza si no se puede leer. */
export async function leerBaseContable(): Promise<BaseContable> {
  try {
    const g = await db().get<BaseContable>(CLAVE);
    if (g?.lineas?.length) return g;
  } catch {
    // sin caché: se lee la planilla
  }
  const base = await leerPlanilla();
  await db().set(CLAVE, base, { ex: TTL_SEGUNDOS }).catch(() => {});
  return base;
}

export async function olvidarBaseContable() {
  await db().del(CLAVE).catch(() => {});
}

/** Una línea de la cuenta de proveedores que cargó o pagó un documento de compra. */
export type PartidaDoc = {
  tipo: string;
  numero: string;
  debe: number;
  haber: number;
  /** Vencimiento de la cuota a la que se refiere. */
  vence: string;
  /** Comprobante donde está la línea (para abrirlo). */
  compTipo: string;
  compNumero: string;
  fecha: string;
};

const rutPlano = (s: string) => s.replace(/[^0-9kK]/g, "").replace(/^0+/, "").toLowerCase();

/**
 * Líneas de la cuenta de proveedores (21107…) de un proveedor sobre ciertos documentos, leídas de
 * la planilla: el cargo de cada cuota (haber, al registrar la factura) y cada pago (debe, en el
 * comprobante de egreso, cheque o traspaso). Solo trae el año que cubre la planilla.
 */
export async function partidasDeDocumentos(rut: string, numeros: Set<string>): Promise<PartidaDoc[]> {
  const id = process.env.MOVIMIENTOS_SHEET_ID || SHEET_POR_DEFECTO;
  const [a, b, c] = await Promise.all([
    readRange(id, `${HOJA}!B2:D`),
    readRange(id, `${HOJA}!I2:M`),
    readRange(id, `${HOJA}!U2:Y`),
  ]);
  const quiero = rutPlano(rut);
  const out: PartidaDoc[] = [];
  for (let i = 0; i < a.length; i++) {
    const cuenta = a[i]?.[0] ?? "";
    if (!cuenta.startsWith("21107") || cuenta === "2110703003") continue;
    const numero = String(b[i]?.[3] ?? "").replace(/\.0$/, "");
    if (!numeros.has(numero) || rutPlano(b[i]?.[0] ?? "") !== quiero) continue;
    out.push({
      tipo: b[i]?.[1] ?? "",
      numero,
      debe: num(a[i]?.[1]),
      haber: num(a[i]?.[2]),
      vence: dia(b[i]?.[4]),
      compTipo: c[i]?.[1] ?? "",
      compNumero: String(c[i]?.[0] ?? ""),
      fecha: dia(c[i]?.[4]),
    });
  }
  return out;
}
