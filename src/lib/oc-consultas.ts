import { db } from "@/lib/chat";

/**
 * Artículos de una OC sobre los que un aprobador le preguntó algo a Adquisiciones.
 * La marca queda hasta que alguien la da por aclarada (con el motivo) en la pestaña
 * Aprobación OC. La conversación completa se guarda en un historial sin vencimiento.
 */
export type ConsultaLinea = { por: string; ts: number; mensaje: string };
export type Consultas = Record<string, ConsultaLinea>;
export type EventoConsulta = {
  tipo: "consulta" | "respuesta" | "aclarado" | "anulada";
  /** N° de línea de la OC a las que se refiere (vacío = la OC completa, p. ej. al anularla). */
  lineas: number[];
  por: string;
  ts: number;
  texto: string;
};

const k = (numero: number) => `occonsulta:${numero}`;
const kHist = (numero: number) => `occonsulta:hist:${numero}`;
const VIGENCIA_SEGUNDOS = 90 * 24 * 3600;

export async function registrarEvento(numero: number, evento: EventoConsulta): Promise<void> {
  await db().rpush(kHist(numero), evento);
}

/**
 * Historial de una OC, del más antiguo al más nuevo. Las consultas abiertas antes de
 * que existiera el historial se agregan a partir de su marca.
 */
export async function leerHistorial(numero: number): Promise<EventoConsulta[]> {
  const [eventos, abiertas] = await Promise.all([
    db().lrange<EventoConsulta>(kHist(numero), 0, -1),
    leerConsultas(numero),
  ]);
  const antiguas = Object.entries(abiertas)
    .filter(([linea, c]) => !eventos.some((e) => e.ts === c.ts && e.lineas.includes(Number(linea))))
    .map(([linea, c]): EventoConsulta => ({ tipo: "consulta", lineas: [Number(linea)], por: c.por, ts: c.ts, texto: c.mensaje }));
  return [...antiguas, ...eventos].sort((a, b) => a.ts - b.ts);
}

export async function leerConsultas(numero: number): Promise<Consultas> {
  return (await db().hgetall<Consultas>(k(numero))) ?? {};
}

/**
 * Consultas abiertas de una OC que aún apuntan a un artículo de la OC. Si el
 * gestor eliminó o cambió el artículo, la marca queda huérfana (no se ve en
 * ningún renglón y bloquea la aprobación): se da por aclarada sola, con una nota
 * en el historial.
 */
export async function consultasVigentes(numero: number, lineasDeLaOC: number[]): Promise<Consultas> {
  const abiertas = await leerConsultas(numero);
  const vigentes: Consultas = {};
  for (const [linea, c] of Object.entries(abiertas)) {
    if (lineasDeLaOC.includes(Number(linea))) {
      vigentes[linea] = c;
      continue;
    }
    await aclararConsulta(numero, Number(linea));
    await registrarEvento(numero, {
      tipo: "aclarado",
      lineas: [Number(linea)],
      por: "sistema",
      ts: Date.now(),
      texto: "El artículo consultado ya no está en la OC (se eliminó o se modificó), la consulta se cerró sola.",
    });
  }
  return vigentes;
}

export async function marcarConsulta(
  numero: number,
  lineas: number[],
  consulta: ConsultaLinea
): Promise<void> {
  await db().hset(k(numero), Object.fromEntries(lineas.map((l) => [String(l), consulta])));
  await db().expire(k(numero), VIGENCIA_SEGUNDOS);
  await registrarEvento(numero, {
    tipo: "consulta",
    lineas,
    por: consulta.por,
    ts: consulta.ts,
    texto: consulta.mensaje,
  });
}

export async function aclararConsulta(numero: number, linea: number): Promise<void> {
  await db().hdel(k(numero), String(linea));
}

/** N° de todas las OC que tienen una consulta abierta o un historial guardado. */
export async function ocsConConsultas(): Promise<number[]> {
  const claves = await db().keys("occonsulta:*");
  return Array.from(new Set(claves.map((c) => Number(c.split(":").pop())).filter(Boolean)));
}
