import { NextResponse } from "next/server";
import { haySesionProveedores } from "@/lib/auth";
import { ocPorEstadoProveedor } from "@/lib/defontana";

export const maxDuration = 60;

/** GET ?rut= → OC del año en curso de un proveedor, sumadas por estado (solo lectura). */
export async function GET(request: Request) {
  if (!(await haySesionProveedores())) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  const rut = new URL(request.url).searchParams.get("rut");
  if (!rut) return NextResponse.json({ error: "Falta el RUT." }, { status: 400 });
  try {
    return NextResponse.json({ estados: await ocPorEstadoProveedor(rut) });
  } catch (e) {
    console.error("[oc-estados]", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "No se pudieron leer las OC. Reintenta." }, { status: 502 });
  }
}
