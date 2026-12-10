import { NextResponse } from "next/server";
import { esAreaAprobacion, guardarAprobador, guardarSoloVer } from "@/lib/aprobadores-oc";
import { getGoogleEmail } from "@/lib/google-oauth";
import { eliminarUsuario, guardarUsuario, perfilDeEmail, validarEntrada } from "@/lib/usuarios";

/**
 * Administración de cuentas: solo el admin. Los cambios valen en todas las instancias en
 * unos 15 segundos (y cierran las sesiones abiertas de quien pierda el acceso).
 *
 * POST { accion: "guardar", email, perfil, areas, ve, nombres, aprueba }   agrega o actualiza
 *        (aprueba: áreas cuyas OC ve y aprueba; vacío = sin acceso; soloVer: ve sin aprobar)
 * POST { accion: "eliminar", email }                              quita la cuenta
 */
export async function POST(request: Request) {
  const yo = await getGoogleEmail();
  if (!(await perfilDeEmail(yo))?.admin) {
    return NextResponse.json({ error: "No autorizado." }, { status: 403 });
  }
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: "JSON inválido." }, { status: 400 });

  try {
    if (body.accion === "guardar") {
      const v = validarEntrada(body);
      if (typeof v === "string") return NextResponse.json({ error: v }, { status: 400 });
      const aprueba = Array.isArray(body.aprueba) ? body.aprueba.filter(esAreaAprobacion) : null;
      if (body.soloVer === true && aprueba?.length === 0) {
        return NextResponse.json({ error: "Para «solo ver» marca las áreas cuyas OC verá." }, { status: 400 });
      }
      await guardarUsuario(v.email, v.entrada);
      if (aprueba) {
        // Primero la marca de solo ver: así nunca queda aprobando ni por un instante.
        await guardarSoloVer(v.email, body.soloVer === true);
        await guardarAprobador(v.email, aprueba);
      }
      return NextResponse.json({ ok: true, email: v.email });
    }
    if (body.accion === "eliminar") {
      const v = validarEntrada({ ...body, perfil: "adquisiciones" });
      if (typeof v === "string") return NextResponse.json({ error: v }, { status: 400 });
      if (!(await eliminarUsuario(v.email))) {
        return NextResponse.json({ error: "Esa cuenta no está en la lista." }, { status: 404 });
      }
      await guardarAprobador(v.email, []);
      await guardarSoloVer(v.email, false);
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ error: "Acción no válida." }, { status: 400 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
