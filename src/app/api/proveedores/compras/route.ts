import { NextResponse } from "next/server";
import { haySesionProveedores } from "@/lib/auth";
import { comprasDeProveedor } from "@/lib/compras-proveedor";

export const maxDuration = 60;

/** GET ?rut= → compras de un proveedor por año (solo lectura, desde las planillas contables). */
export async function GET(request: Request) {
  if (!(await haySesionProveedores())) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  const rut = new URL(request.url).searchParams.get("rut");
  if (!rut) return NextResponse.json({ error: "Falta el RUT." }, { status: 400 });
  try {
    return NextResponse.json(await comprasDeProveedor(rut));
  } catch (e) {
    console.error("[compras-proveedor]", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "No se pudieron leer las compras. Reintenta." }, { status: 502 });
  }
}
