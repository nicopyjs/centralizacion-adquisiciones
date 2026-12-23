import { NextResponse } from "next/server";
import { haySesionProveedores } from "@/lib/auth";
import { db } from "@/lib/chat";
import { getCentrosNegocio } from "@/lib/centros";
import { type ConvenioOC, conveniosDeProveedor } from "@/lib/defontana";
import { guardarConvenios, ocsDeConvenios } from "@/lib/convenios-especiales";
import { leerBaseContable, partidasDeDocumentos } from "@/lib/movimientos-contables";
import { rutClave } from "@/lib/proveedores-maestro";

export const maxDuration = 120;

const FRESCO_MS = 15 * 60_000;
const calc = (rut: string) => `convenios-calculo4:${rutClave(rut)}`;
type Guardado = { calculado: number; ocs: number[]; convenios: ConvenioOC[] };

/** GET ?rut=[&refrescar=1] → convenios especiales del proveedor, calculados (se guardan 15 min). */
export async function GET(request: Request) {
  if (!(await haySesionProveedores())) return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  const params = new URL(request.url).searchParams;
  const rut = params.get("rut") ?? "";
  if (!rutClave(rut)) return NextResponse.json({ error: "Falta el RUT." }, { status: 400 });
  const ocs = await ocsDeConvenios(rut);
  if (ocs.length === 0) return NextResponse.json({ convenios: [], ocs: [], calculado: Date.now() });

  if (params.get("refrescar") !== "1") {
    const g = await db().get<Guardado>(calc(rut)).catch(() => null);
    if (g && g.ocs.join(",") === ocs.join(",") && Date.now() - g.calculado < FRESCO_MS) {
      return NextResponse.json({ convenios: g.convenios, ocs, calculado: g.calculado });
    }
  }
  let base: Awaited<ReturnType<typeof leerBaseContable>> | undefined;
  try {
    base = await leerBaseContable();
  } catch (e) {
    console.error("[convenios] sin planilla de movimientos:", e instanceof Error ? e.message : e);
  }
  let nombres = new Map<string, string>();
  try {
    nombres = new Map((await getCentrosNegocio()).map((c) => [c.codigo, c.descripcion]));
  } catch {
    // sin catálogo
  }
  try {
    const convenios = await conveniosDeProveedor(rut, ocs, nombres, base, (numeros) => partidasDeDocumentos(rut, numeros));
    const calculado = Date.now();
    // Con partes fallidas no se guarda: se vuelve a calcular en la próxima consulta.
    if (convenios.every((c) => c.avisos.length === 0)) {
      await db().set(calc(rut), { calculado, ocs, convenios } satisfies Guardado, { ex: 24 * 3600 }).catch(() => {});
    }
    return NextResponse.json({ convenios, ocs, calculado });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "No se pudo calcular." }, { status: 502 });
  }
}

/** PUT { rut, ocs: number[] } → guarda las OC del convenio especial (solo Adquisiciones). */
export async function PUT(request: Request) {
  if (!(await haySesionProveedores())) return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { rut?: unknown; ocs?: unknown } | null;
  const rut = typeof body?.rut === "string" ? body.rut : "";
  const ocs = body?.ocs;
  if (!rutClave(rut) || !Array.isArray(ocs) || ocs.length > 100 || !ocs.every((n) => Number.isInteger(n) && n > 0)) {
    return NextResponse.json({ error: "Datos inválidos." }, { status: 400 });
  }
  await guardarConvenios(rut, ocs as number[]);
  await db().del(calc(rut)).catch(() => {});
  return NextResponse.json({ ok: true });
}
