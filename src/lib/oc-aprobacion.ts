import { avisarAlSolicitante } from "@/lib/avisos";
import { db } from "@/lib/chat";
import { tieneConexionGoogle } from "@/lib/google-oauth";
import { notificar } from "@/lib/notificaciones";
import { correosAdmin, correosAdquisiciones } from "@/lib/usuarios";
import { articulosSheetId, readRange } from "@/lib/google-sheets";
import { detalleOC, ocsIngresadas } from "@/lib/defontana";

/**
 * OC creadas desde la app que esperan aprobación en Defontana. Defontana no avisa
 * cuando se aprueba una OC, así que un cron revisa estas OC y, cuando dejan de
 * estar «Ingresado», avisa a quien hizo el pedido y a Adquisiciones.
 */
export type OCPendiente = {
  numero: number;
  folio: string;
  area: string;
  proveedor?: string;
  /** Cuenta Google que creó la OC: de ahí sale el correo de aprobación. */
  enviadoPor: string;
  ts: number;
};

const INDICE = "ocpend:indice";
const kOC = (n: number) => `ocpend:${n}`;
/** Quién creó cada OC desde la app; sin vencimiento (Defontana no entrega ese dato). */
const kGestor = (n: number) => `occreador:${n}`;
const VIGENCIA_SEGUNDOS = 30 * 24 * 3600;

export async function registrarOCPendiente(p: Omit<OCPendiente, "ts">): Promise<void> {
  try {
    await db().set(kOC(p.numero), { ...p, ts: Date.now() }, { ex: VIGENCIA_SEGUNDOS });
    await db().sadd(INDICE, String(p.numero));
    await db().set(kGestor(p.numero), p.enviadoPor);
  } catch (err) {
    console.error("No se pudo registrar la OC pendiente:", err instanceof Error ? err.message : err);
  }
}

/**
 * Avisa que la OC se aprobó (chat + correo a quien hizo el pedido y a Adquisiciones)
 * y la saca de la vigilancia. El aviso lleva una clave anti-duplicado: si la
 * aprobación se hizo desde la app y el cron pasa después, el correo sale una sola vez.
 */
export async function cerrarOCAprobada(p: OCPendiente, aprobadoPor?: string): Promise<void> {
  // Quien envía no recibe su propio correo (queda en Enviados). Si la aprobó otra
  // persona con Gmail conectado, el aviso sale desde ella y quien creó la OC va de
  // destinatario. Sin aprobador conocido (cron) o sin Gmail, sale desde el creador.
  const creador = p.enviadoPor;
  const desdeAprobador =
    aprobadoPor && aprobadoPor !== creador && (await tieneConexionGoogle(aprobadoPor).catch(() => false));
  await avisarAlSolicitante(
    p.folio,
    p.area,
    `se aprobó la OC ${p.numero}${p.proveedor ? ` (${p.proveedor})` : ""} de tu pedido.`,
    { clave: `oc-aprobada:${p.numero}`, ttlSegundos: 7 * 24 * 3600 },
    {
      titulo: `Se aprobó la OC ${p.numero}`,
      introCorreo: `Se aprobó la OC ${p.numero}${p.proveedor ? ` a ${p.proveedor}` : ""} de tu pedido ${p.folio}. Adjuntamos el PDF.`,
      pdfOC: p.numero,
      correo: true,
      conAdquisiciones: true,
      conGerencia: true,
      enviarDesde: desdeAprobador ? aprobadoPor : creador,
      ademas: desdeAprobador ? [creador] : [],
    }
  );
  // Aviso dentro de la app (campanita) para quien creó la OC, los admins y todo Adquisiciones; una sola
  // vez por OC y persona, y no a quien acaba de aprobarla.
  const destinatarios = new Set([creador, ...correosAdmin(), ...(await correosAdquisiciones().catch(() => []))].map((e) => e?.trim().toLowerCase()).filter(Boolean));
  for (const email of destinatarios) {
    if (email === aprobadoPor?.trim().toLowerCase()) continue;
    const nuevo = await db()
      .set(`aviso:notif-oc:${p.numero}:${email}`, "1", { nx: true, ex: 7 * 24 * 3600 })
      .catch(() => "OK");
    if (!nuevo) continue;
    await notificar(email, {
      texto: `Se aprobó la OC ${p.numero}${p.proveedor ? ` (${p.proveedor})` : ""} del pedido ${p.folio}.`,
      href: `/gestion-pedidos?pedido=${encodeURIComponent(p.folio)}`,
    });
  }
  await db().del(kOC(p.numero));
  await db().srem(INDICE, String(p.numero));
}

/** Saca una OC de la vigilancia (p. ej. porque se anuló). */
export async function descartarOCPendiente(numero: number): Promise<void> {
  await db().del(kOC(numero));
  await db().srem(INDICE, String(numero));
}

/** Revisa las OC pendientes; devuelve cuántas revisó y a cuántas les avisó. */
export async function revisarOCPendientes(): Promise<{ revisadas: number; aprobadas: number }> {
  const numeros = (await db().smembers(INDICE)) as (string | number)[];
  let aprobadas = 0;
  for (const n of numeros) {
    const numero = Number(n);
    const p = await db().get<OCPendiente>(kOC(numero));
    if (!p) {
      await db().srem(INDICE, String(n)); // venció la vigencia
      continue;
    }
    const d = await detalleOC(numero).catch(() => null);
    if (!d || d.estado === "Ingresado") continue;
    if (d.estado !== "Anulado") {
      aprobadas++;
      await cerrarOCAprobada(p);
    } else {
      await db().del(kOC(numero));
      await db().srem(INDICE, String(n));
    }
  }
  return { revisadas: numeros.length, aprobadas };
}

/** OC creadas desde la app que siguen esperando aprobación (la más nueva primero). */
export async function listarOCPendientes(): Promise<OCPendiente[]> {
  const numeros = (await db().smembers(INDICE)) as (string | number)[];
  const lista: OCPendiente[] = [];
  for (const n of numeros) {
    const p = await db().get<OCPendiente>(kOC(Number(n)));
    if (p) lista.push(p);
  }
  return lista.sort((a, b) => b.ts - a.ts);
}

/** Área según el prefijo del centro de negocio (RCT, SST, INT, TYP); lo demás es «Otras áreas». */
export function areaDeCentro(centro: string): string {
  switch (centro.trim().slice(0, 3).toUpperCase()) {
    case "INT":
      return "Instalaciones";
    case "RCT":
      return "Refacciones";
    case "SST":
      return "Servicio Técnico";
    case "TYP":
      return "Transición y Postventa";
    default:
      return "Otras áreas";
  }
}

const cacheConteo = new Map<string, { n: number; hasta: number }>();

/**
 * Cuántas OC esperan aprobación en esas áreas (para la insignia del navbar). Más
 * liviano que `ocsPorAprobar`: no lee la planilla, y cachea 60 s porque el navbar
 * lo pide en cada pantalla.
 */
export async function contarOCPorAprobar(areas: string[]): Promise<number> {
  const clave = [...areas].sort().join("|");
  const hit = cacheConteo.get(clave);
  if (hit && hit.hasta > Date.now()) return hit.n;
  const [ingresadas, registro] = await Promise.all([ocsIngresadas(90), listarOCPendientes()]);
  const reg = new Map(registro.map((p) => [p.numero, p]));
  const n = ingresadas.filter((o) =>
    areas.includes((reg.get(o.numero)?.area || areaDeCentro(o.centro)).trim().toLowerCase())
  ).length;
  cacheConteo.set(clave, { n, hasta: Date.now() + 60_000 });
  return n;
}

export type OCPorAprobar = {
  numero: number;
  area: string;
  folio: string;
  proveedor: string;
  centro: string;
  fecha: string;
  /** Gestor: cuenta que la creó desde la app; vacío si no hay registro. */
  creadaPor: string;
  /** Quien hizo el pedido (columna «Solicitante» de la planilla). */
  solicitante: string;
  /** N° de presupuesto del pedido; vacío si no tiene. */
  presupuesto: string;
  /** Área del pedido según la planilla; vacío si el folio no está en ella. */
  areaPedido: string;
  ts: number;
};

/**
 * Todas las OC «Ingresado» de Defontana (últimos 90 días) de las áreas dadas, hayan
 * nacido en la app o no. El pedido sale del registro de la app o del comentario
 * («Pedido INT-12») que la app pone al crearlas.
 */
export async function ocsPorAprobar(areas: string[]): Promise<OCPorAprobar[]> {
  const [ingresadas, registro] = await Promise.all([ocsIngresadas(90), listarOCPendientes()]);
  const reg = new Map(registro.map((p) => [p.numero, p]));
  const filas = await readRange(articulosSheetId(), "Pedidos!A2:AB").catch(() => []);
  const pedidoDe = new Map<string, { solicitante: string; area: string; presupuesto: string }>();
  for (const f of filas) {
    const id = String(f[0] ?? "").trim();
    // Un pedido tiene varias filas: basta que una traiga el presupuesto.
    const presupuesto = String(f[27] ?? "").trim() || pedidoDe.get(id)?.presupuesto || "";
    pedidoDe.set(id, {
      solicitante: String(f[2] ?? "").trim(),
      area: String(f[3] ?? "").trim(),
      presupuesto,
    });
  }
  const lista = ingresadas
    .map((o): OCPorAprobar => {
      const p = reg.get(o.numero);
      const folio = p?.folio || /\b([A-Z]{3}-\d+)\b/.exec(o.comentario.toUpperCase())?.[1] || "";
      return {
        numero: o.numero,
        area: p?.area || areaDeCentro(o.centro),
        folio,
        solicitante: pedidoDe.get(folio)?.solicitante ?? "",
        presupuesto: pedidoDe.get(folio)?.presupuesto ?? "",
        areaPedido: pedidoDe.get(folio)?.area ?? "",
        proveedor: o.proveedor,
        centro: o.centro,
        fecha: o.fecha,
        creadaPor: p?.enviadoPor ?? "",
        ts: p?.ts ?? 0,
      };
    })
    .filter((o) => areas.includes(o.area.trim().toLowerCase()));
  await Promise.all(
    lista.map(async (o) => {
      if (!o.creadaPor) o.creadaPor = (await db().get<string>(kGestor(o.numero)).catch(() => null)) ?? "";
    })
  );
  return lista;
}
