import { NextResponse } from "next/server";
import { haySesionProveedores } from "@/lib/auth";
import { buscarProveedores, rutFormateado } from "@/lib/proveedores-maestro";

/** GET ?q=texto → hasta 8 proveedores de la planilla cuyo nombre o RUT coincide. */
export async function GET(request: Request) {
  if (!(await haySesionProveedores())) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  const q = (new URL(request.url).searchParams.get("q") ?? "").trim();
  if (q.length < 2) return NextResponse.json({ proveedores: [] });
  try {
    const hallados = await buscarProveedores(q);
    return NextResponse.json({
      proveedores: hallados.map((p) => ({ rut: rutFormateado(p.rut), nombre: p.nombre, giro: p.giro })),
    });
  } catch (e) {
    console.error("[proveedores/buscar]", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "No se pudo leer la lista de proveedores." }, { status: 502 });
  }
}
