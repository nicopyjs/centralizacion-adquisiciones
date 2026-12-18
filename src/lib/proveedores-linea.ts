import { db } from "@/lib/chat";
import { rutClave } from "@/lib/proveedores-maestro";

/**
 * Proveedores con línea de crédito. La línea pactada es un acuerdo comercial (no sale de
 * Defontana). Los valores de abajo son los iniciales; el monto vigente se edita desde las
 * estadísticas comerciales y queda guardado (Redis), y manda por sobre estos.
 * Para sumar un proveedor a la lista principal, agregar una fila.
 */
export type ProveedorConLinea = {
  id: string;
  nombre: string;
  rut: string;
  /** CLP */
  lineaPactada: number;
};

export const PROVEEDORES_CON_LINEA: ProveedorConLinea[] = [
  { id: "anwo", nombre: "ANWO", rut: "99.574.860-6", lineaPactada: 150_000_000 },
  // Línea pactada de prueba (valor provisorio): reemplazar por la real.
  { id: "bosch", nombre: "ROBERT BOSCH", rut: "96.853.390-8", lineaPactada: 50_000_000 },
  { id: "jireh", nombre: "DUCTOS JIREH", rut: "77.215.425-9", lineaPactada: 30_000_000 },
  { id: "dimaco", nombre: "DIMACO", rut: "93.072.000-3", lineaPactada: 40_000_000 },
];

const clave = (rut: string) => `linea-pactada:${rutClave(rut)}`;

/** Línea editada a mano para ese RUT (0 = «sin línea»), o undefined si nunca se editó. */
export async function lineaEditada(rut: string): Promise<number | undefined> {
  const v = await db().get<number>(clave(rut)).catch(() => null);
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined;
}

/** Línea vigente: la editada si existe; si no, la inicial (o null si no tiene). */
export async function lineaVigente(rut: string, inicial: number | null): Promise<number | null> {
  return (await lineaEditada(rut)) ?? inicial;
}

export async function guardarLineaPactada(rut: string, monto: number): Promise<void> {
  await db().set(clave(rut), Math.round(monto));
}
