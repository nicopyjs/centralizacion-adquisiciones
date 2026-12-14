import { NextResponse } from "next/server";
import { haySesion } from "@/lib/auth";
import { db } from "@/lib/chat";
import { getCentrosNegocio } from "@/lib/centros";
import { type LineaProveedor, lineaDeProveedor } from "@/lib/defontana";
import { PROVEEDORES_CON_LINEA } from "@/lib/proveedores-linea";

export const maxDuration = 120;

const TTL_SEGUNDOS = 15 * 60;

type Guardado = { calculado: number; datos: LineaProveedor };

/**
 * GET → línea de crédito de cada proveedor con convenio: OC sin consumir, facturas y
 * cheques pendientes (todo desde Defontana, solo lectura). Se guarda 15 minutos
 * porque recorrer las partidas de un proveedor toma decenas de segundos;
 * ?refrescar=1 fuerza el cálculo.
 */
export async function GET(request: Request) {
  if (!(await haySesion())) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  const refrescar = new URL(request.url).searchParams.get("refrescar") === "1";
  let nombresCentro = new Map<string, string>();
  try {
    nombresCentro = new Map((await getCentrosNegocio()).map((c) => [c.codigo, c.descripcion]));
  } catch {
    // sin catálogo: se muestra el código
  }
  const proveedores = await Promise.all(
    PROVEEDORES_CON_LINEA.map(async (p) => {
      const clave = `linea-proveedor:${p.id}`;
      if (!refrescar) {
        try {
          const g = await db().get<Guardado>(clave);
          if (g?.datos) return { ...p, ...g.datos, calculado: g.calculado };
        } catch {
          // sin caché: se calcula
        }
      }
      const datos = await lineaDeProveedor(p.rut, nombresCentro);
      const calculado = Date.now();
      // Un cálculo con partes fallidas no se guarda como definitivo.
      if (datos.avisos.length === 0) {
        await db().set(clave, { calculado, datos } satisfies Guardado, { ex: TTL_SEGUNDOS }).catch(() => {});
      }
      return { ...p, ...datos, calculado };
    })
  );
  return NextResponse.json({ proveedores });
}
