import { NextResponse } from "next/server";
import { haySesion } from "@/lib/auth";
import { pdfDeOC } from "@/lib/defontana";

/**
 * PDF imprimible de una OC de Defontana (formato estándar de la API), para
 * abrirlo o descargarlo desde Gestión de Pedidos. Solo lectura.
 *
 * GET ?numero=4820
 */
export async function GET(request: Request) {
  if (!(await haySesion())) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  const numero = Number(new URL(request.url).searchParams.get("numero"));
  if (!Number.isInteger(numero) || numero <= 0 || numero > 99_999_999) {
    return NextResponse.json({ error: "N° de OC inválido." }, { status: 400 });
  }
  try {
    const datos = await pdfDeOC(numero);
    if (!datos) {
      return NextResponse.json(
        { error: `Defontana no entregó el PDF de la OC ${numero}.` },
        { status: 404 }
      );
    }
    return new NextResponse(new Uint8Array(datos), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="OC ${numero}.pdf"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
