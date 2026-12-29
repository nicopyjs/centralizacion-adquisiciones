import { NextResponse } from "next/server";
import { haySesion } from "@/lib/auth";
import { ocsEmitidas, type OCEmitida } from "@/lib/defontana";
import { leerHistorial } from "@/lib/oc-consultas";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export type OCKpi = OCEmitida & { motivo: string; por: string; anuladaTs: number };

const DIAS = 400;
const VIGENCIA_MS = 5 * 60_000;
let cache: { ts: number; ocs: OCKpi[] } | null = null;

/**
 * OC emitidas en Defontana en los últimos ~13 meses (cualquier estado), para el
 * KPI de OC creadas y anuladas. De las anuladas se agrega el motivo y quién la
 * anuló cuando se anuló desde la app (las anuladas directo en Defontana salen sin motivo).
 * Solo lectura.
 */
export async function GET() {
  if (!(await haySesion())) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  if (cache && Date.now() - cache.ts < VIGENCIA_MS) return NextResponse.json({ ocs: cache.ocs });
  try {
    const hoy = new Date();
    const desde = new Date(hoy.getTime() - DIAS * 86_400_000);
    const ymd = (d: Date) => d.toISOString().slice(0, 10);
    const lista = await ocsEmitidas(ymd(desde), ymd(hoy));
    const ocs: OCKpi[] = [];
    const anuladas = lista.filter((o) => o.estado === "Anulado");
    const info = new Map<number, { motivo: string; por: string; ts: number }>();
    for (let i = 0; i < anuladas.length; i += 10) {
      await Promise.all(
        anuladas.slice(i, i + 10).map(async (o) => {
          const ev = (await leerHistorial(o.numero).catch(() => [])).findLast((e) => e.tipo === "anulada");
          if (ev) info.set(o.numero, { motivo: ev.texto, por: ev.por, ts: ev.ts });
        })
      );
    }
    for (const o of lista) {
      const a = info.get(o.numero);
      ocs.push({ ...o, motivo: a?.motivo ?? "", por: a?.por ?? "", anuladaTs: a?.ts ?? 0 });
    }
    cache = { ts: Date.now(), ocs };
    return NextResponse.json({ ocs });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Error desconocido" }, { status: 502 });
  }
}
