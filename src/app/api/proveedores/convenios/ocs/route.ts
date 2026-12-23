import { NextResponse } from "next/server";
import { haySesionProveedores } from "@/lib/auth";
import { getCentrosNegocio } from "@/lib/centros";
import { listarOCProveedor } from "@/lib/defontana";

export const maxDuration = 60;

/** GET ?rut=&anio= → OC del proveedor emitidas ese año (sin anuladas) para elegir las de un convenio especial. */
export async function GET(request: Request) {
  if (!(await haySesionProveedores())) return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  const params = new URL(request.url).searchParams;
  const rut = params.get("rut") ?? "";
  const anio = Number(params.get("anio"));
  if (!rut) return NextResponse.json({ error: "Falta el RUT." }, { status: 400 });
  if (!Number.isInteger(anio) || anio < 2000 || anio > new Date().getFullYear()) {
    return NextResponse.json({ error: "Elige el año de las OC." }, { status: 400 });
  }
  let nombres = new Map<string, string>();
  try {
    nombres = new Map((await getCentrosNegocio()).map((c) => [c.codigo, c.descripcion]));
  } catch {
    // sin catálogo: se muestra el código
  }
  try {
    return NextResponse.json({ ocs: await listarOCProveedor(rut, nombres, anio) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "No se pudieron leer las OC." }, { status: 502 });
  }
}
