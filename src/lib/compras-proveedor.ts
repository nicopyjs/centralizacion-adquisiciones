import { db } from "@/lib/chat";
import { readRange } from "@/lib/google-sheets";

/**
 * Compras por proveedor y año (IVA incluido), sumadas desde las planillas de movimientos
 * contables que deja el ETL: comprobantes de compra (Cpra_*) en la cuenta de proveedores.
 * Facturas menos notas de crédito. Solo servidor (lee con la cuenta de servicio).
 */
const HISTORICO_POR_DEFECTO = "15xMsuXMCpybua22fZhunG2vL2Nbtlr-8-8rGobI-mhc"; // 2021–2025
const ACTUAL_POR_DEFECTO = "1IGN_SaV7zKqwMRGc21N_avA-pyWtI4sY6IxnADbU9oU"; // año en curso
const HOJA = "'Hoja 1'";
/** 2110702001 y hermanas: facturas por pagar, con la ficha del proveedor. */
const PREFIJO_PROVEEDORES = "21107020";

type Resumen = {
  /** RUT normalizado → año → compras netas. */
  compras: Record<string, Record<string, number>>;
  /** Fecha del último comprobante de la planilla (YYYY-MM-DD). */
  hasta: string;
};

const rutNorm = (s: string) => s.replace(/[.\s]/g, "").replace(/^0+/, "").toLowerCase();
const num = (v: string | undefined) => Number((v ?? "").replace(/\./g, "").replace(",", ".")) || 0;

async function leerPlanilla(id: string): Promise<Resumen> {
  const [a, b, c] = await Promise.all([
    readRange(id, `${HOJA}!B2:D`), // cuenta, debe, haber
    readRange(id, `${HOJA}!I2:I`), // ficha (RUT)
    readRange(id, `${HOJA}!V2:Y`), // tipo comprobante, año, ingreso, fecha
  ]);
  const compras: Resumen["compras"] = {};
  let hasta = "";
  for (let i = 0; i < a.length; i++) {
    const fecha = (c[i]?.[3] ?? "").slice(0, 10);
    if (fecha > hasta) hasta = fecha;
    const rut = rutNorm(b[i]?.[0] ?? "");
    if (!rut || !(a[i]?.[0] ?? "").startsWith(PREFIJO_PROVEEDORES) || !(c[i]?.[0] ?? "").startsWith("Cpra_")) continue;
    const anio = fecha.slice(0, 4);
    const porAnio = (compras[rut] ??= {});
    // Haber − debe: las NC entran al debe y restan; la aplicación de la NC a su factura se anula sola.
    porAnio[anio] = (porAnio[anio] ?? 0) + num(a[i]?.[2]) - num(a[i]?.[1]);
  }
  if (!hasta) throw new Error("La planilla de movimientos contables vino vacía.");
  return { compras, hasta };
}

async function resumen(clave: string, id: string, segundos: number): Promise<Resumen> {
  try {
    const g = await db().get<Resumen>(clave);
    if (g?.hasta) return g;
  } catch {
    // sin caché: se lee la planilla
  }
  const r = await leerPlanilla(id);
  await db().set(clave, r, { ex: segundos }).catch(() => {});
  return r;
}

export type ComprasProveedor = { porAnio: Record<string, number>; hasta: string };

export async function comprasDeProveedor(rut: string): Promise<ComprasProveedor> {
  // Los años cerrados casi no cambian; el año en curso se refresca cada 30 min.
  const [historico, actual] = await Promise.all([
    resumen("compras-proveedor:historico:v1", process.env.HISTORICO_SHEET_ID || HISTORICO_POR_DEFECTO, 24 * 3600),
    resumen("compras-proveedor:actual:v1", process.env.MOVIMIENTOS_SHEET_ID || ACTUAL_POR_DEFECTO, 30 * 60),
  ]);
  const clave = rutNorm(rut);
  return { porAnio: { ...historico.compras[clave], ...actual.compras[clave] }, hasta: actual.hasta };
}
