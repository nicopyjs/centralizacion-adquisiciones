import { db } from "@/lib/chat";
import { rutClave } from "@/lib/proveedores-maestro";

/** OC elegidas como «convenio especial» de cada proveedor (Redis, por RUT). */
const clave = (rut: string) => `convenios-especiales:${rutClave(rut)}`;

export async function ocsDeConvenios(rut: string): Promise<number[]> {
  const v = await db().get<number[]>(clave(rut)).catch(() => null);
  return Array.isArray(v) ? v.filter((n) => Number.isInteger(n) && n > 0) : [];
}

export async function guardarConvenios(rut: string, ocs: number[]): Promise<void> {
  const unicas = Array.from(new Set(ocs)).sort((a, b) => b - a);
  if (unicas.length === 0) await db().del(clave(rut));
  else await db().set(clave(rut), unicas);
}
