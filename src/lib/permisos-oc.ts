import { getGoogleEmail } from "@/lib/google-oauth";
import { ESTADOS_OC_ASOCIABLES } from "@/lib/defontana";

/**
 * Quiénes pueden asociar artículos a OC en estado «Ingresado» (aún sin aprobar). El resto
 * solo asocia OC Aprobadas o Parcialmente Recepcionadas (regla de Adquisiciones).
 * Se puede cambiar sin tocar el código con GESTORES_OC_INGRESADA (correos separados por coma).
 */
const POR_DEFECTO = ["npalma@nebchile.cl"];

function correosAutorizados(): string[] {
  const env = process.env.GESTORES_OC_INGRESADA;
  const lista = env ? env.split(",") : POR_DEFECTO;
  return lista.map((c) => c.trim().toLowerCase()).filter(Boolean);
}

/** Estados de OC que el usuario actual (sesión de Google) puede asociar a un pedido. */
export async function estadosAsociablesDelUsuario(): Promise<string[]> {
  const email = ((await getGoogleEmail()) ?? "").toLowerCase();
  return email && correosAutorizados().includes(email)
    ? [...ESTADOS_OC_ASOCIABLES, "Ingresado"]
    : ESTADOS_OC_ASOCIABLES;
}
