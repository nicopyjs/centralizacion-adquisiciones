import { perfilDeEmail } from "@/lib/usuarios";

/**
 * Quién ve la pestaña «Aprobación OC» y de qué áreas (texto de la columna «Área»
 * de la planilla, en minúsculas). Los admins ven todas.
 */
const POR_CUENTA: Record<string, string[]> = {
  "felipe.bustos@nebchile.cl": ["instalaciones", "refacciones"],
  "ercio@nebchile.cl": ["servicio técnico", "transición y postventa"],
};

const TODAS = [
  "instalaciones",
  "refacciones",
  "servicio técnico",
  "transición y postventa",
  "otras áreas",
];

/** Áreas cuyas OC puede ver esta cuenta; lista vacía si no tiene acceso. */
export async function areasAprobador(email: string | null): Promise<string[]> {
  if (!email) return [];
  const e = email.trim().toLowerCase();
  if (POR_CUENTA[e]) return POR_CUENTA[e];
  const usuario = await perfilDeEmail(e).catch(() => null);
  return usuario?.admin ? TODAS : [];
}
