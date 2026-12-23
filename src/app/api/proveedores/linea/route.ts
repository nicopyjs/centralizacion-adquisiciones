import { NextResponse, after } from "next/server";
import { haySesionProveedores } from "@/lib/auth";
import { db } from "@/lib/chat";
import { getCentrosNegocio } from "@/lib/centros";
import { type LineaProveedor, lineaDeProveedor } from "@/lib/defontana";
import { leerBaseContable, olvidarBaseContable } from "@/lib/movimientos-contables";
import { PROVEEDORES_CON_LINEA, lineaVigente, proveedoresConLinea } from "@/lib/proveedores-linea";
import { proveedorPorRut, rutClave, rutFormateado } from "@/lib/proveedores-maestro";

export const maxDuration = 120;

/** Pasado este tiempo el dato se muestra igual, pero se recalcula por detrás. */
const FRESCO_MS = 15 * 60_000;
/** El último cálculo se conserva (así la página nunca espera); vence solo si nadie entra en una semana. */
const TTL_SEGUNDOS = 7 * 24 * 3600;
const CLAVE_CANDADO = "linea-proveedor:recalculando";

type Guardado = { calculado: number; datos: LineaProveedor };

/**
 * GET → línea de crédito de cada proveedor con convenio: OC sin consumir, facturas y
 * cheques pendientes y anticipos (solo lectura). Se muestra siempre el último cálculo
 * guardado y, si tiene más de 15 minutos, se recalcula por detrás; solo la primera vez
 * (o con ?refrescar=1) se espera el cálculo. Los cheques y anticipos salen de la planilla
 * de movimientos contables más la API para los últimos días.
 */
export async function GET(request: Request) {
  if (!(await haySesionProveedores())) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  const params = new URL(request.url).searchParams;
  const refrescar = params.get("refrescar") === "1";
  const rutBuscado = params.get("rut");

  // Un proveedor buscado en la lista: si tiene convenio se devuelve con su línea; si no,
  // sin línea pactada (solo lo que se debe). Se calcula al momento, solo ese proveedor.
  if (rutBuscado) {
    const conv = PROVEEDORES_CON_LINEA.find((p) => rutClave(p.rut) === rutClave(rutBuscado));
    const maestro = await proveedorPorRut(rutBuscado).catch(() => undefined);
    if (!conv && !maestro) {
      return NextResponse.json({ error: "Proveedor no encontrado en la lista." }, { status: 404 });
    }
    let base: Awaited<ReturnType<typeof leerBaseContable>> | undefined;
    try {
      base = await leerBaseContable();
    } catch (e) {
      console.error("[linea-proveedores] sin planilla de movimientos:", e instanceof Error ? e.message : e);
    }
    let nombresCentro = new Map<string, string>();
    try {
      nombresCentro = new Map((await getCentrosNegocio()).map((c) => [c.codigo, c.descripcion]));
    } catch {
      // sin catálogo: se muestra el código
    }
    const rut = conv?.rut ?? rutFormateado(rutBuscado);
    const datos = await lineaDeProveedor(rut, nombresCentro, base);
    const proveedor = {
      id: conv?.id ?? `rut-${rutClave(rut)}`,
      nombre: conv?.nombre ?? maestro!.nombre,
      lineaPactada: await lineaVigente(rut, conv?.lineaPactada ?? null),
      ...datos,
      condicionPago: datos.condicionPago || maestro?.condicionPago || "",
      calculado: Date.now(),
    };
    return NextResponse.json({ proveedores: [proveedor], actualizando: false });
  }
  const clave = (id: string) => `linea-proveedor:${id}`;
  const lista = await proveedoresConLinea();

  /** Base de cheques y anticipos (la planilla + la API solo para los últimos días) y nombres de centros. */
  async function contexto(forzarPlanilla: boolean) {
    // Si la planilla no se puede leer, se calcula todo por la API (más lento).
    let base: Awaited<ReturnType<typeof leerBaseContable>> | undefined;
    if (forzarPlanilla) await olvidarBaseContable();
    try {
      base = await leerBaseContable();
    } catch (e) {
      console.error("[linea-proveedores] sin planilla de movimientos:", e instanceof Error ? e.message : e);
    }
    let nombresCentro = new Map<string, string>();
    try {
      nombresCentro = new Map((await getCentrosNegocio()).map((c) => [c.codigo, c.descripcion]));
    } catch {
      // sin catálogo: se muestra el código
    }
    return { base, nombresCentro };
  }

  async function calcular(p: (typeof lista)[number], ctx: Awaited<ReturnType<typeof contexto>>) {
    const datos = await lineaDeProveedor(p.rut, ctx.nombresCentro, ctx.base);
    const calculado = Date.now();
    // Un cálculo con partes fallidas no reemplaza al último bueno.
    if (datos.avisos.length === 0) {
      await db().set(clave(p.id), { calculado, datos } satisfies Guardado, { ex: TTL_SEGUNDOS }).catch(() => {});
    }
    return { ...p, ...datos, calculado };
  }

  async function recalcular(forzarPlanilla: boolean) {
    const ctx = await contexto(forzarPlanilla);
    return Promise.all(lista.map((p) => calcular(p, ctx)));
  }

  if (!refrescar) {
    const guardados = await Promise.all(lista.map((p) => db().get<Guardado>(clave(p.id)).catch(() => null)));
    // Solo se calculan los que nunca se han calculado (p. ej. uno al que recién se le puso línea).
    const faltan = lista.filter((_, i) => !guardados[i]?.datos);
    const ctx = faltan.length > 0 ? await contexto(false) : null;
    const nuevos = new Map((await Promise.all(faltan.map((p) => calcular(p, ctx!)))).map((r) => [r.id, r]));
    const proveedores = lista.map((p, i) => nuevos.get(p.id) ?? { ...p, ...guardados[i]!.datos, calculado: guardados[i]!.calculado });
    const viejo = Math.min(...proveedores.map((p) => p.calculado)) < Date.now() - FRESCO_MS;
    let actualizando = false;
    if (viejo) {
      // Un solo recálculo a la vez: el candado vence solo por si el proceso se corta.
      const tomado = await db().set(CLAVE_CANDADO, "1", { nx: true, ex: 150 }).catch(() => null);
      if (tomado) {
        actualizando = true;
        after(async () => {
          try {
            await recalcular(false);
          } catch (e) {
            console.error("[linea-proveedores] recálculo en segundo plano:", e instanceof Error ? e.message : e);
          } finally {
            await db().del(CLAVE_CANDADO).catch(() => {});
          }
        });
      } else {
        actualizando = true; // otro recálculo ya está en curso
      }
    }
    return NextResponse.json({ proveedores, actualizando });
  }
  const proveedores = await recalcular(refrescar);
  return NextResponse.json({ proveedores, actualizando: false });
}
