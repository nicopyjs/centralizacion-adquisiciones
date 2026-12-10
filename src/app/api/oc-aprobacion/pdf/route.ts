import { NextResponse } from "next/server";
import { areasAprobador } from "@/lib/aprobadores-oc";
import { pdfDeOCConPedido } from "@/lib/oc-pdf-sello";
import { getGoogleEmail } from "@/lib/google-oauth";
import { ocsPorAprobar } from "@/lib/oc-aprobacion";

export const dynamic = "force-dynamic";

/** PDF de una OC pendiente, solo si es de un área del aprobador. */
export async function GET(request: Request) {
  const areas = await areasAprobador(await getGoogleEmail());
  const numero = Number(new URL(request.url).searchParams.get("numero"));
  if (areas.length === 0) return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  const pendiente = (await ocsPorAprobar(areas)).find((p) => p.numero === numero);
  if (!pendiente) {
    return NextResponse.json({ error: "OC no encontrada." }, { status: 404 });
  }
  const datos = await pdfDeOCConPedido(numero, pendiente.folio).catch(() => null);
  if (!datos) return NextResponse.json({ error: "No se pudo obtener el PDF." }, { status: 502 });
  return new NextResponse(new Uint8Array(datos), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="OC ${numero}.pdf"`,
    },
  });
}
