import { NextResponse } from "next/server";
import { getPerfil } from "@/lib/auth";
import { getCentrosNegocio } from "@/lib/centros";
import { listarOCProveedor } from "@/lib/defontana";

export const maxDuration = 60;

/** GET ?rut= → OC del proveedor (últimos 2 años, sin anuladas) para elegir las de un convenio especial. */
export async function GET(request: Request) {
  if ((await getPerfil()) !== "adquisiciones") return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  const rut = new URL(request.url).searchParams.get("rut") ?? "";
  if (!rut) return NextResponse.json({ error: "Falta el RUT." }, { status: 400 });
  let nombres = new Map<string, string>();
  try {
    nombres = new Map((await getCentrosNegocio()).map((c) => [c.codigo, c.descripcion]));
  } catch {
    // sin catálogo: se muestra el código
  }
  try {
    return NextResponse.json({ ocs: await listarOCProveedor(rut, nombres) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "No se pudieron leer las OC." }, { status: 502 });
  }
}
