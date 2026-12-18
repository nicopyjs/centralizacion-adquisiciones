import { db } from "@/lib/chat";
import { proveedorPorRut, rutClave, rutFormateado } from "@/lib/proveedores-maestro";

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

const PREFIJO = "linea-pactada:";

/**
 * Los proveedores que se muestran siempre en la lista: los iniciales y cualquier otro al que se le
 * haya puesto una línea pactada (aunque se haya buscado a mano), con la línea vigente. Quien queda
 * con línea 0 sale de la lista. Ordenados de mayor a menor línea pactada.
 */
export async function proveedoresConLinea(): Promise<ProveedorConLinea[]> {
  const editadas = new Map<string, number>();
  try {
    const claves: string[] = [];
    let cursor: string | number = 0;
    for (let i = 0; i < 50; i++) {
      const [siguiente, lote]: [string | number, string[]] = await db().scan(cursor, { match: `${PREFIJO}*`, count: 200 });
      claves.push(...lote);
      cursor = siguiente;
      if (String(cursor) === "0") break;
    }
    if (claves.length > 0) {
      const valores = await db().mget<(number | null)[]>(...claves);
      claves.forEach((k, i) => {
        const v = valores[i];
        if (typeof v === "number" && Number.isFinite(v) && v >= 0) editadas.set(k.slice(PREFIJO.length), v);
      });
    }
  } catch (e) {
    console.error("[linea-proveedores] no pude leer las líneas editadas:", e instanceof Error ? e.message : e);
  }
  const lista: ProveedorConLinea[] = PROVEEDORES_CON_LINEA.map((p) => ({ ...p, lineaPactada: editadas.get(rutClave(p.rut)) ?? p.lineaPactada }));
  for (const [k, monto] of editadas) {
    if (monto <= 0 || lista.some((p) => rutClave(p.rut) === k)) continue;
    const m = await proveedorPorRut(k).catch(() => undefined);
    lista.push({ id: `rut-${k}`, nombre: m?.nombre ?? k, rut: m?.rut ?? rutFormateado(k), lineaPactada: monto });
  }
  return lista.filter((p) => p.lineaPactada > 0).sort((a, b) => b.lineaPactada - a.lineaPactada);
}
