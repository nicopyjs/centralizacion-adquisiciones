import { db } from "@/lib/chat";

/**
 * Avisos personales dentro de la app (campanita del navbar). Se guardan por cuenta
 * de correo; hoy se usan para avisar a quien creó una OC que ya se aprobó.
 */
export type Notificacion = {
  id: string;
  texto: string;
  ts: number;
  /** Enlace al que lleva el aviso, si corresponde. */
  href?: string;
  leida: boolean;
};

const MAX = 30;
const VIGENCIA_SEGUNDOS = 30 * 24 * 3600;
const kNotif = (email: string) => `notif:${email.trim().toLowerCase()}`;

export async function notificar(
  email: string,
  n: { texto: string; href?: string }
): Promise<void> {
  try {
    const item: Notificacion = { id: crypto.randomUUID(), ts: Date.now(), leida: false, ...n };
    await db().lpush(kNotif(email), item);
    await db().ltrim(kNotif(email), 0, MAX - 1);
    await db().expire(kNotif(email), VIGENCIA_SEGUNDOS);
  } catch (err) {
    console.error("No se pudo guardar la notificación:", err instanceof Error ? err.message : err);
  }
}

/** Las más nuevas primero. */
export async function listarNotificaciones(email: string): Promise<Notificacion[]> {
  return (await db().lrange<Notificacion>(kNotif(email), 0, MAX - 1)) ?? [];
}

export async function marcarLeidas(email: string): Promise<void> {
  const lista = await listarNotificaciones(email);
  if (!lista.some((n) => !n.leida)) return;
  const k = kNotif(email);
  await db().del(k);
  // lpush deja el último valor al frente: se reinserta de la más vieja a la más nueva.
  for (const n of [...lista].reverse()) await db().lpush(k, { ...n, leida: true });
  await db().expire(k, VIGENCIA_SEGUNDOS);
}
