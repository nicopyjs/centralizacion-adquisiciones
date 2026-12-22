import { NextResponse } from "next/server";
import { getGoogleEmail } from "@/lib/google-oauth";
import { listarNotificaciones, marcarLeidas } from "@/lib/notificaciones";

export const dynamic = "force-dynamic";

/** Avisos personales de la cuenta conectada (campanita del navbar). */
export async function GET() {
  const email = await getGoogleEmail();
  if (!email) return NextResponse.json({ notificaciones: [] });
  try {
    return NextResponse.json({ notificaciones: await listarNotificaciones(email) });
  } catch {
    return NextResponse.json({ notificaciones: [] });
  }
}

/** Marca todos los avisos como leídos. */
export async function POST() {
  const email = await getGoogleEmail();
  if (!email) return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  try {
    await marcarLeidas(email);
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "No se pudo actualizar." }, { status: 500 });
  }
}
