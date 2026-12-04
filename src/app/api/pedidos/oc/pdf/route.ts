import { NextResponse } from "next/server";
import { haySesion } from "@/lib/auth";
import { pdfDeOC } from "@/lib/defontana";
import { articulosSheetId, readRange } from "@/lib/google-sheets";
import { pdfDeOCDelPedido } from "@/lib/oc-pdf";

/**
 * PDF imprimible de una OC de Defontana (formato estándar de la API), para
 * abrirlo o descargarlo desde Gestión de Pedidos. Solo lectura en Defontana.
 *
 * GET ?numero=4820                 PDF recién pedido a Defontana
 * GET ?numero=4820&pedido=INT-89   el PDF guardado en la carpeta Drive del pedido;
 *                                  si aún no está, se pide a Defontana y se guarda ahí
 *                                  (la OC debe estar asociada a ese pedido)
 */
export async function GET(request: Request) {
  if (!(await haySesion())) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  const q = new URL(request.url).searchParams;
  const numero = Number(q.get("numero"));
  const pedido = (q.get("pedido") ?? "").trim();
  if (!Number.isInteger(numero) || numero <= 0 || numero > 99_999_999) {
    return NextResponse.json({ error: "N° de OC inválido." }, { status: 400 });
  }
  try {
    let datos: Buffer | null;
    if (pedido) {
      // Solo se guarda en la carpeta de un pedido que realmente tiene esa OC.
      const rows = await readRange(articulosSheetId(), "Pedidos!A2:AA");
      const asociada = rows.some(
        (r) => String(r[0] ?? "").trim() === pedido && String(r[26] ?? "").trim() === String(numero)
      );
      if (!asociada) {
        return NextResponse.json({ error: `La OC ${numero} no está asociada al pedido ${pedido}.` }, { status: 404 });
      }
      datos = (await pdfDeOCDelPedido(pedido, numero))?.datos ?? null;
    } else {
      datos = await pdfDeOC(numero);
    }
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
