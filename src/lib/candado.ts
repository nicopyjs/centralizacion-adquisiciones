import { db } from "@/lib/chat";

/**
 * Candado corto contra el doble envío (doble clic, reintento de red): solo el
 * primero que lo toma sigue. Si Redis no responde, no bloquea: los demás
 * controles (duplicado en Defontana, topes de la OC) siguen funcionando.
 */
export async function tomarCandado(clave: string, segundos = 90): Promise<boolean> {
  try {
    const r = await db().set(`candado:${clave}`, "1", { nx: true, ex: segundos });
    return r === "OK";
  } catch {
    return true;
  }
}

export async function soltarCandado(clave: string): Promise<void> {
  try {
    await db().del(`candado:${clave}`);
  } catch {
    /* expira solo */
  }
}
