import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

/**
 * Acceso por perfil. El perfil sale del correo @nebchile.cl con que se inicia
 * sesión en Google (ver `src/lib/usuarios.ts`); no hay contraseñas. La sesión
 * es una cookie httpOnly firmada con HMAC que lleva el perfil.
 *
 * Perfiles:
 *  - adquisiciones : gestiona los pedidos (Gestión de Pedidos, con edición)
 *  - supervisor    : consulta los pedidos de su área (solo lectura)
 *  - maestro       : igual que supervisor
 *  - proveedores   : solo ve Gestión comercial proveedores (sin pedidos ni KPIs)
 *
 * Supervisor y maestro inician sesión eligiendo además un área (Refacciones,
 * Servicio Técnico, Instalaciones, Transición y Postventa) y solo ven los
 * pedidos de esa área; el filtro se aplica en el servidor.
 *
 * Variable de entorno:
 *  - GESTION_SESSION_SECRET  : secreto para firmar la cookie. Al cambiarlo, las
 *                              sesiones abiertas dejan de valer.
 */

export type Perfil = "adquisiciones" | "supervisor" | "maestro" | "proveedores";
/** adquisiciones edita todo; solicitante (supervisor/maestro) solo consulta. */
export type Rol = "adquisiciones" | "solicitante";

export const PERFILES: { id: Perfil; label: string }[] = [
  { id: "adquisiciones", label: "Adquisiciones" },
  { id: "supervisor", label: "Supervisor" },
  { id: "maestro", label: "Maestro" },
  { id: "proveedores", label: "Proveedores" },
];

export type Area =
  | "refacciones"
  | "servicio-tecnico"
  | "instalaciones"
  | "transicion-postventa";

/** `label` es el valor guardado en la columna "Área" de la hoja Pedidos. */
export const AREAS: { id: Area; label: string }[] = [
  { id: "refacciones", label: "Refacciones" },
  { id: "servicio-tecnico", label: "Servicio Técnico" },
  { id: "instalaciones", label: "Instalaciones" },
  { id: "transicion-postventa", label: "Transición y Postventa" },
];

export function esArea(v: unknown): v is Area {
  return AREAS.some((a) => a.id === v);
}

export function areaLabel(area: Area): string {
  return AREAS.find((a) => a.id === area)?.label ?? area;
}

/** Sesión: perfil + área (solo supervisor/maestro; Adquisiciones ve todo). */
export type Sesion = { perfil: Perfil; area: Area | null };

export const SESSION_COOKIE = "gestion_session";
export const SESSION_SECONDS = 60 * 60 * 24 * 30; // 30 días, como la cuenta Google conectada

export function perfilLabel(perfil: Perfil): string {
  return PERFILES.find((p) => p.id === perfil)?.label ?? perfil;
}

export function rolDe(perfil: Perfil): Rol {
  return perfil === "adquisiciones" ? "adquisiciones" : "solicitante";
}

export function esPerfil(v: unknown): v is Perfil {
  return PERFILES.some((p) => p.id === v);
}

function secret(): string {
  // Mismo valor por defecto que antes (así no se cierran las sesiones abiertas);
  // en producción conviene definir GESTION_SESSION_SECRET.
  return process.env.GESTION_SESSION_SECRET || "gestion:adq2026";
}

function firmar(payload: string): string {
  return createHmac("sha256", secret()).update(payload).digest("hex");
}

function iguales(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/** Token con vencimiento: `<perfil>.<área o "-">.<expira en ms>.<firma>`. */
export function crearToken(perfil: Perfil, area: Area | null): string {
  const payload = `${perfil}.${area ?? "-"}.${Date.now() + SESSION_SECONDS * 1000}`;
  return `${payload}.${firmar(payload)}`;
}

function sesionDeToken(token: string | undefined): Sesion | null {
  if (!token) return null;
  const [perfil, area, exp, firma] = token.split(".");
  if (!esPerfil(perfil) || !area || !exp || !firma) return null;
  if (!iguales(firma, firmar(`${perfil}.${area}.${exp}`))) return null;
  if (Number(exp) <= Date.now()) return null;
  if (perfil === "adquisiciones" || perfil === "proveedores") return { perfil, area: null };
  return esArea(area) ? { perfil, area } : null;
}

/**
 * Sesión actual, o null si no hay sesión válida. La cookie dura 30 días, así que se
 * contrasta con la lista de Usuarios: si a la cuenta le cambiaron el perfil o el área,
 * manda la lista. Antes la página abría con el perfil viejo, la API respondía 401 y el
 * navegador se quedaba recargando sin fin.
 */
export async function getSesion(): Promise<Sesion | null> {
  const store = await cookies();
  const sesion = sesionDeToken(store.get(SESSION_COOKIE)?.value);
  if (!sesion) return null;
  // (Imports dinámicos: usuarios.ts importa este archivo.)
  const [{ getGoogleEmail }, { perfilDeEmail }] = await Promise.all([
    import("@/lib/google-oauth"),
    import("@/lib/usuarios"),
  ]);
  const email = await getGoogleEmail();
  if (!email) return sesion;
  const usuario = await perfilDeEmail(email);
  if (!usuario) return null;
  // El admin elige vista (Adquisiciones o un área): su cookie manda.
  if (usuario.admin) return sesion;
  if (usuario.perfil === "adquisiciones" || usuario.perfil === "proveedores") {
    return { perfil: usuario.perfil, area: null };
  }
  if (sesion.area && usuario.areas.includes(sesion.area)) return sesion;
  const area = usuario.areas[0];
  return area ? { perfil: usuario.perfil, area } : null;
}

/** Perfil de la sesión actual, o null si no hay sesión válida. */
export async function getPerfil(): Promise<Perfil | null> {
  return (await getSesion())?.perfil ?? null;
}

/**
 * ¿La sesión puede usar Gestión comercial proveedores? Adquisiciones y el perfil
 * «proveedores», siempre que la cuenta siga en la lista con ese mismo perfil.
 */
export async function haySesionProveedores(): Promise<boolean> {
  const perfil = await getPerfil();
  if (perfil !== "adquisiciones" && perfil !== "proveedores") return false;
  const [{ getGoogleEmail }, { perfilDeEmail }] = await Promise.all([
    import("@/lib/google-oauth"),
    import("@/lib/usuarios"),
  ]);
  return (await perfilDeEmail(await getGoogleEmail()))?.perfil === perfil;
}

/** ¿La petición actual trae una sesión válida de Adquisiciones? */
export async function haySesion(): Promise<boolean> {
  if ((await getPerfil()) !== "adquisiciones") return false;
  // La cookie dura 30 días: si la cuenta ya no está en la lista de Adquisiciones, no vale.
  // (Imports dinámicos: usuarios.ts importa este archivo.)
  const [{ getGoogleEmail }, { perfilDeEmail }] = await Promise.all([
    import("@/lib/google-oauth"),
    import("@/lib/usuarios"),
  ]);
  return (await perfilDeEmail(await getGoogleEmail()))?.perfil === "adquisiciones";
}
