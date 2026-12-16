import { type Area, areaLabel, esArea } from "@/lib/auth";
import { db } from "@/lib/chat";
import { perfilDeEmail } from "@/lib/usuarios";

/**
 * Quién ve la pestaña «Aprobación OC» y las OC de qué áreas. Se administra en la
 * pestaña Usuarios (solo admin) y se guarda en la base de datos; los admins aprueban
 * todas. «otras» son las OC cuyo centro no es de ninguna de las cuatro áreas.
 */
export type AreaAprobacion = Area | "otras";

const CLAVE = "aprobadores-oc:config";

/** Lista inicial, mientras no se haya guardado ningún cambio. */
const INICIAL: Record<string, AreaAprobacion[]> = {
  "felipe.bustos@nebchile.cl": ["instalaciones", "refacciones"],
  "ercio@nebchile.cl": ["servicio-tecnico", "transicion-postventa"],
};

export const esAreaAprobacion = (v: unknown): v is AreaAprobacion => v === "otras" || esArea(v);

export async function leerAprobadores(): Promise<Record<string, AreaAprobacion[]>> {
  const guardado = await db().get<Record<string, AreaAprobacion[]>>(CLAVE);
  return guardado && typeof guardado === "object" ? guardado : { ...INICIAL };
}

/** Define las áreas que aprueba una cuenta; lista vacía = ya no aprueba. */
export async function guardarAprobador(email: string, areas: AreaAprobacion[]): Promise<void> {
  const cfg = await leerAprobadores();
  if (areas.length === 0) delete cfg[email];
  else cfg[email] = Array.from(new Set(areas));
  await db().set(CLAVE, cfg);
}

/** Como aparece el área en la planilla, en minúsculas (para comparar). */
const etiqueta = (a: AreaAprobacion) => (a === "otras" ? "otras áreas" : areaLabel(a).toLowerCase());

const TODAS: AreaAprobacion[] = [
  "instalaciones",
  "refacciones",
  "servicio-tecnico",
  "transicion-postventa",
  "otras",
];

/** Áreas cuyas OC puede ver y aprobar esta cuenta; lista vacía si no tiene acceso. */
export async function areasAprobador(email: string | null): Promise<string[]> {
  if (!email) return [];
  const e = email.trim().toLowerCase();
  const usuario = await perfilDeEmail(e).catch(() => null);
  // Sin acceso a la app no aprueba, aunque figure en la lista de aprobadores.
  if (!usuario) return [];
  if (usuario.admin) return TODAS.map(etiqueta);
  // Si la base no responde, nadie más que el admin aprueba.
  const cfg = await leerAprobadores().catch(() => ({}) as Record<string, AreaAprobacion[]>);
  return (cfg[e] ?? []).map(etiqueta);
}

/** Cuentas que ven las OC de sus áreas pero no aprueban ni abren o cierran consultas. */
const CLAVE_SOLO_VER = "aprobadores-oc:solo-ver";

export async function leerSoloVer(): Promise<string[]> {
  const guardado = await db().get<string[]>(CLAVE_SOLO_VER);
  return Array.isArray(guardado) ? guardado : [];
}

export async function guardarSoloVer(email: string, soloVer: boolean): Promise<void> {
  const resto = (await leerSoloVer()).filter((e) => e !== email);
  await db().set(CLAVE_SOLO_VER, soloVer ? [...resto, email] : resto);
}

/** ¿Puede aprobar (y gestionar consultas) además de mirar? */
export async function puedeAprobar(email: string | null): Promise<boolean> {
  if (!email) return false;
  const e = email.trim().toLowerCase();
  if ((await areasAprobador(e)).length === 0) return false;
  if ((await perfilDeEmail(e).catch(() => null))?.admin) return true;
  // Si la base no responde, no se aprueba.
  return leerSoloVer().then((l) => !l.includes(e), () => false);
}

/** ¿Puede responder y aclarar consultas? Quien aprueba, y Adquisiciones aunque solo mire. */
export async function puedeResponder(email: string | null): Promise<boolean> {
  if (await puedeAprobar(email)) return true;
  if (!email || (await areasAprobador(email)).length === 0) return false;
  return (await perfilDeEmail(email.trim().toLowerCase()).catch(() => null))?.perfil === "adquisiciones";
}
