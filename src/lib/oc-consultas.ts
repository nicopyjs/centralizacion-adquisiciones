import { db } from "@/lib/chat";

/**
 * Artículos de una OC sobre los que un aprobador le preguntó algo a Adquisiciones.
 * La respuesta se conversa por correo; la marca queda hasta que alguien la da por
 * aclarada en la pestaña Aprobación OC.
 */
export type ConsultaLinea = { por: string; ts: number; mensaje: string };
export type Consultas = Record<string, ConsultaLinea>;

const k = (numero: number) => `occonsulta:${numero}`;
const VIGENCIA_SEGUNDOS = 90 * 24 * 3600;

export async function leerConsultas(numero: number): Promise<Consultas> {
  return (await db().hgetall<Consultas>(k(numero))) ?? {};
}

export async function marcarConsulta(
  numero: number,
  lineas: number[],
  consulta: ConsultaLinea
): Promise<void> {
  await db().hset(k(numero), Object.fromEntries(lineas.map((l) => [String(l), consulta])));
  await db().expire(k(numero), VIGENCIA_SEGUNDOS);
}

export async function aclararConsulta(numero: number, linea: number): Promise<void> {
  await db().hdel(k(numero), String(linea));
}
