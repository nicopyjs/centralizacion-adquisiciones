import { AREAS, areaLabel, esArea, type Area, type Perfil } from "@/lib/auth";
import { db } from "@/lib/chat";

/**
 * Perfil que recibe cada cuenta @nebchile.cl al entrar con Google. Es la
 * única forma de entrar a las vistas restringidas; una cuenta que no está en
 * la lista no tiene acceso.
 *
 *  - adquisiciones : gestiona todos los pedidos.
 *  - admin         : Adquisiciones + supervisor de todas las áreas; cambia de
 *                    vista (Gestión de Pedidos / Pedidos del Área) sin cerrar sesión.
 *                    Está fijo en el código (ADMINS) y no se puede editar.
 *  - proveedores   : solo entra a Gestión comercial proveedores.
 *  - supervisor    : consulta/reporta los pedidos de sus áreas. Quien está en
 *                    más de un área (p. ej. nicolas, ercio) puede cambiar de
 *                    área; la sesión trabaja en una a la vez. Ve solo los pedidos
 *                    que él mismo pidió («propios») o todos los de su área («area»).
 *
 * La lista se edita desde la pestaña Usuarios (solo admin) y se guarda en la base
 * de datos. Lo que está abajo es la lista inicial —con la que parte la base— y el
 * respaldo si la base no responde.
 */
export type EntradaUsuario =
  | { perfil: "adquisiciones" }
  | { perfil: "proveedores" }
  | { perfil: "supervisor"; areas: Area[]; ve: "propios" | "area"; nombres: string[] };

const ADQUISICIONES = ["dsuazo", "pecheverria", "cbustos", "kgutierrez"];
const ADMINS = ["npalma"];
/** Correos de los admins (fijos en el código). */
export const correosAdmin = (): string[] => ADMINS.map((u) => `${u}${DOMINIO}`);
const TODAS_LAS_AREAS: Area[] = AREAS.map((a) => a.id);

const POR_AREA: Record<Area, string[]> = {
  refacciones: ["cvidal", "hnanco", "jsanchez", "nicolas", "pjorquera"],
  instalaciones: [
    "atihista",
    "cesalamanca",
    "cesar",
    "epenaloza",
    "ercio",
    "felipe.bustos",
    "fmorales",
    "iaraya",
    "vsantibanez",
  ],
  "servicio-tecnico": [
    "driquelme",
    "ecardenas",
    "ercio",
    "fosorio",
    "mmansilla",
    "nicolas",
    "servicios",
    "torellana",
  ],
  "transicion-postventa": ["iguajardo", "servicios"],
};

/**
 * Pedidos que ve cada supervisor en «Pedidos del Área»: solo los que él mismo pidió
 * (el nombre tal como está en la columna Solicitante de la hoja Pedidos) o, con "area",
 * todos los de su área (jefaturas, cuentas compartidas, personas sin nombre conocido).
 */
const PROPIOS: Record<string, string[] | "area"> = {
  cvidal: ["Constanza Belén Vidal Guerrero"],
  hnanco: ["Helmer Raúl Ñanco Chuhuailao"],
  jsanchez: ["Juan Francisco Sánchez Rojas"],
  pjorquera: ["Pablo Benjamín Jorquera Sánchez"],
  cesalamanca: ["César Esteban Salamanca Salazar"],
  epenaloza: ["Esteban Andrés Peñaloza Sepulveda"],
  "felipe.bustos": ["Felipe Sebastián Bustos Quezada"],
  fmorales: ["Franco Ignacio Morales Caceres"],
  iaraya: ["Ignacio Araya"],
  fosorio: ["Fabian Esteban Osorio Cid"],
  mmansilla: ["Miguel Angel Mansilla Caica"],
  iguajardo: ["Ignacio Alberto Guajardo Palma"],
};

const DOMINIO = "@nebchile.cl";

/** Lista inicial (y respaldo): lo que hay en este archivo, por correo completo. */
function listaBase(): Record<string, EntradaUsuario> {
  const m: Record<string, EntradaUsuario> = {};
  for (const [area, usuarios] of Object.entries(POR_AREA) as [Area, string[]][]) {
    for (const u of usuarios) {
      const email = `${u}${DOMINIO}`;
      const previo = m[email];
      if (previo?.perfil === "supervisor") {
        previo.areas.push(area);
      } else {
        const propios = PROPIOS[u];
        m[email] = {
          perfil: "supervisor",
          areas: [area],
          ve: Array.isArray(propios) ? "propios" : "area",
          nombres: Array.isArray(propios) ? [...propios] : [],
        };
      }
    }
  }
  for (const u of ADQUISICIONES) m[`${u}${DOMINIO}`] = { perfil: "adquisiciones" };
  return m;
}

const CLAVE = "usuarios:config";
const VIGENCIA_MS = 15_000;
let cache: { cfg: Record<string, EntradaUsuario>; ts: number } | null = null;

/**
 * Lista vigente de cuentas. Se recuerda 15 s por instancia (un cambio se ve en todas en
 * ese tiempo) y se guarda en la base de datos; si esta falla, se usa la última leída o,
 * en su defecto, la lista inicial del código.
 */
async function config(): Promise<Record<string, EntradaUsuario>> {
  if (cache && Date.now() - cache.ts < VIGENCIA_MS) return cache.cfg;
  let cfg: Record<string, EntradaUsuario>;
  try {
    const guardada = await db().get<Record<string, EntradaUsuario>>(CLAVE);
    cfg = guardada && typeof guardada === "object" ? guardada : listaBase();
  } catch (err) {
    console.error("Usuarios: no se pudo leer la lista, se usa la anterior:", err instanceof Error ? err.message : err);
    cfg = cache?.cfg ?? listaBase();
  }
  cache = { cfg, ts: Date.now() };
  return cfg;
}

/** Cuentas con perfil Adquisiciones (las de la lista de Usuarios), sin los admins. */
export async function correosAdquisiciones(): Promise<string[]> {
  return Object.entries(await config())
    .filter(([, e]) => e.perfil === "adquisiciones")
    .map(([email]) => email);
}

export type PerfilUsuario = { perfil: Perfil; areas: Area[]; admin: boolean };

/** Perfil y áreas permitidas de un correo, o null si no tiene acceso. */
export async function perfilDeEmail(email: string | null | undefined): Promise<PerfilUsuario | null> {
  const correo = (email ?? "").toLowerCase();
  if (ADMINS.some((u) => `${u}${DOMINIO}` === correo)) {
    return { perfil: "adquisiciones", areas: TODAS_LAS_AREAS, admin: true };
  }
  const e = (await config())[correo];
  if (!e) return null;
  if (e.perfil === "proveedores") return { perfil: "proveedores", areas: [], admin: false };
  return e.perfil === "adquisiciones"
    ? { perfil: "adquisiciones", areas: [], admin: false }
    : { perfil: "supervisor", areas: e.areas, admin: false };
}

/**
 * ¿Sigue autorizada la cuenta de una sesión que ya está abierta? Las cookies duran 30
 * días: si se quita a alguien de la lista (o de un área) debe perder el acceso de
 * inmediato, no cuando venza su cookie. Sin cuenta Google (maestros) no aplica.
 */
export async function sigueAutorizado(
  email: string | null | undefined,
  area: Area | null
): Promise<boolean> {
  if (!email) return true;
  const u = await perfilDeEmail(email);
  if (!u) return false;
  return area === null || u.areas.includes(area);
}

/** Minúsculas y sin tildes ni espacios repetidos, para comparar nombres. */
export function normNombre(v: string | null | undefined): string {
  return (v ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Nombres (normalizados) de los solicitantes cuyos pedidos puede ver este correo en
 * «Pedidos del Área», o null si ve todos los de su área (admin, jefaturas, sin nombre).
 */
export async function nombresPropios(email: string | null | undefined): Promise<Set<string> | null> {
  const correo = (email ?? "").toLowerCase();
  const u = await perfilDeEmail(correo);
  if (!u || u.admin || u.perfil !== "supervisor") return null;
  const e = (await config())[correo];
  if (!e || e.perfil !== "supervisor" || e.ve !== "propios" || e.nombres.length === 0) return null;
  return new Set(e.nombres.map(normNombre));
}

/** ¿El pedido de este solicitante lo ve quien tiene estos nombres propios (null = todos)? */
export function esDeSolicitante(propios: Set<string> | null, solicitante: string): boolean {
  return propios === null || propios.has(normNombre(solicitante));
}

export type FilaUsuario = {
  email: string;
  perfil: "admin" | "adquisiciones" | "proveedores" | "supervisor";
  areas: Area[];
  /** "todo": ve todos los pedidos; "area": todos los de su área; "propios": solo los suyos. */
  ve: "todo" | "area" | "propios";
  /** Nombres con los que se le reconocen sus pedidos (solo si ve "propios"). */
  nombres: string[];
  /** true si no se puede editar (admin: fijo en el código). */
  fijo: boolean;
};

/** Todas las cuentas con acceso, para la pantalla de administración de usuarios. */
export async function listaUsuarios(): Promise<FilaUsuario[]> {
  const filas: FilaUsuario[] = ADMINS.map((u) => ({
    email: `${u}${DOMINIO}`,
    perfil: "admin" as const,
    areas: TODAS_LAS_AREAS,
    ve: "todo" as const,
    nombres: [],
    fijo: true,
  }));
  const cfg = await config();
  const orden = (e: EntradaUsuario) => (e.perfil === "adquisiciones" ? 0 : e.perfil === "proveedores" ? 1 : 2);
  const entradas = Object.entries(cfg).sort(
    ([ea, a], [eb, b]) => orden(a) - orden(b) || ea.localeCompare(eb)
  );
  for (const [email, e] of entradas) {
    if (ADMINS.some((u) => `${u}${DOMINIO}` === email)) continue;
    filas.push(
      e.perfil === "adquisiciones" || e.perfil === "proveedores"
        ? { email, perfil: e.perfil, areas: [], ve: "todo", nombres: [], fijo: false }
        : { email, perfil: "supervisor", areas: e.areas, ve: e.ve === "propios" ? "propios" : "area", nombres: e.nombres, fijo: false }
    );
  }
  return filas;
}

const EMAIL_VALIDO = /^[a-z0-9._-]{2,40}@nebchile\.cl$/;

/** Valida y normaliza lo que manda la pantalla de usuarios; devuelve el error en texto si algo falla. */
export function validarEntrada(input: {
  email?: unknown;
  perfil?: unknown;
  areas?: unknown;
  ve?: unknown;
  nombres?: unknown;
}): { email: string; entrada: EntradaUsuario } | string {
  let email = String(input.email ?? "").trim().toLowerCase();
  if (email && !email.includes("@")) email += DOMINIO;
  if (!EMAIL_VALIDO.test(email)) return "El correo debe ser @nebchile.cl (por ejemplo, ejemplo@nebchile.cl).";
  if (ADMINS.some((u) => `${u}${DOMINIO}` === email)) return "Esa cuenta es admin y no se edita aquí.";

  if (input.perfil === "adquisiciones") return { email, entrada: { perfil: "adquisiciones" } };
  if (input.perfil === "proveedores") return { email, entrada: { perfil: "proveedores" } };
  if (input.perfil !== "supervisor") return "Perfil no válido.";

  const areas = (Array.isArray(input.areas) ? input.areas : []).filter(esArea);
  const unicas = Array.from(new Set(areas));
  if (unicas.length === 0) return "Elige al menos un área para el supervisor.";
  const ve = input.ve === "propios" ? "propios" : input.ve === "area" ? "area" : null;
  if (!ve) return "Elige qué pedidos ve.";
  const nombres = Array.from(
    new Set(
      (Array.isArray(input.nombres) ? input.nombres : [])
        .map((n) => String(n ?? "").replace(/\s+/g, " ").trim())
        .filter(Boolean)
    )
  );
  if (nombres.some((n) => n.length > 80) || nombres.length > 5) return "Hasta 5 nombres de máximo 80 caracteres.";
  if (ve === "propios" && nombres.length === 0) {
    return "Para «solo los suyos» indica al menos un nombre tal como aparece en los pedidos.";
  }
  return { email, entrada: { perfil: "supervisor", areas: unicas, ve, nombres: ve === "propios" ? nombres : [] } };
}

async function escribir(cfg: Record<string, EntradaUsuario>): Promise<void> {
  await db().set(CLAVE, cfg);
  cache = { cfg, ts: Date.now() };
}

/** Agrega o actualiza una cuenta (la lista parte de la inicial si aún no hay una guardada). */
export async function guardarUsuario(email: string, entrada: EntradaUsuario): Promise<void> {
  const guardada = await db().get<Record<string, EntradaUsuario>>(CLAVE);
  const cfg = guardada && typeof guardada === "object" ? guardada : listaBase();
  cfg[email] = entrada;
  await escribir(cfg);
}

/** Quita una cuenta de la lista; false si no estaba. */
export async function eliminarUsuario(email: string): Promise<boolean> {
  const guardada = await db().get<Record<string, EntradaUsuario>>(CLAVE);
  const cfg = guardada && typeof guardada === "object" ? guardada : listaBase();
  if (!(email in cfg)) return false;
  delete cfg[email];
  await escribir(cfg);
  return true;
}

/**
 * Áreas (etiquetas de la hoja Pedidos) a las que puede enviar pedidos un
 * correo, o null si no tiene restricción. Quien pertenece a Servicio Técnico
 * solo puede pedir para sus propias áreas (y por tanto solo para sus centros
 * de negocio); el resto de las cuentas no tiene límite.
 */
export async function areasParaEnviar(email: string | null | undefined): Promise<string[] | null> {
  const u = await perfilDeEmail(email);
  if (!u || u.admin || u.perfil !== "supervisor") return null;
  if (!u.areas.includes("servicio-tecnico")) return null;
  return u.areas.map((a) => areaLabel(a));
}
