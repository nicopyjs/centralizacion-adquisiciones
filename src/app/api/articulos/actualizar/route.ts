import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { actualizarCatalogo } from "@/lib/articulos";
import { haySesion } from "@/lib/auth";
import { ambienteDefontana } from "@/lib/defontana";

export const maxDuration = 120;

/** Rehace la hoja del catálogo con el maestro de artículos de Defontana. */
export async function POST() {
  if (!(await haySesion())) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  // La hoja del catálogo es la real: nunca se llena con datos de pruebas.
  if (ambienteDefontana() !== "produccion") {
    return NextResponse.json(
      { error: "Solo disponible en producción (aquí Defontana está en pruebas)." },
      { status: 400 }
    );
  }
  try {
    const resultado = await actualizarCatalogo();
    revalidatePath("/api/articulos");
    return NextResponse.json(resultado);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
