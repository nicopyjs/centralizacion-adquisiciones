import { NextResponse } from "next/server";
import { revisarOCPendientes } from "@/lib/oc-aprobacion";

/**
 * Cron de Vercel (ver vercel.json): avisa de las OC que ya se aprobaron en
 * Defontana. Vercel manda `Authorization: Bearer <CRON_SECRET>`.
 */
export async function GET(request: Request) {
  const secreto = process.env.CRON_SECRET;
  if (!secreto || request.headers.get("authorization") !== `Bearer ${secreto}`) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  try {
    return NextResponse.json({ ok: true, ...(await revisarOCPendientes()) });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
