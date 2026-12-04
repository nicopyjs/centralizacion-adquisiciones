import { areaLabel, type Area, type Perfil } from "@/lib/auth";

/**
 * Perfil que recibe cada cuenta @nebchile.cl al entrar con Google. Es la
 * única forma de entrar a las vistas restringidas; una cuenta que no está en
 * esta lista no tiene acceso.
 *
 *  - adquisiciones : gestiona todos los pedidos.
 *  - admin         : Adquisiciones + supervisor de todas las áreas; cambia de
 *                    vista (Gestión de Pedidos / Pedidos del Área) sin cerrar sesión.
 *  - supervisor    : consulta/reporta los pedidos de sus áreas. Quien está en
 *                    más de un área (p. ej. nicolas, ercio) puede cambiar de
 *                    área; la sesión trabaja en una a la vez.
 *
 * Para agregar o quitar a alguien: editar esta lista (según los grupos de
 * Google Workspace) y desplegar.
 */
type Entrada = { perfil: "adquisiciones" } | { perfil: "supervisor"; areas: Area[] };

const ADQUISICIONES = ["dsuazo", "pecheverria", "cbustos", "kgutierrez"];
const ADMINS = ["npalma"];
const TODAS_LAS_AREAS: Area[] = [
  "refacciones",
  "servicio-tecnico",
  "instalaciones",
  "transicion-postventa",
];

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

const DOMINIO = "@nebchile.cl";

/**
 * Pedidos que ve cada supervisor en «Pedidos del Área»: solo los que él mismo pidió
 * (el nombre tal como está en la columna Solicitante de la hoja Pedidos; se comparan
 * sin tildes ni mayúsculas, y una persona puede tener más de un nombre).
 *
 * Quien no está aquí, o está con "area", ve todos los pedidos de su área: cuentas
 * compartidas, jefaturas y personas que aún no han pedido nada y cuyo nombre no se
 * conoce. Al agregar a alguien a POR_AREA, ponerlo también aquí.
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
  // Jefaturas y cuentas compartidas: ven toda el área.
  nicolas: "area",
  ercio: "area",
  servicios: "area",
  // Sin nombre conocido todavía (no han hecho pedidos): ven toda el área hasta completarlos.
  cesar: "area",
  atihista: "area",
  vsantibanez: "area",
  driquelme: "area",
  ecardenas: "area",
  torellana: "area",
};

/** Minúsculas y sin tildes ni espacios repetidos, para comparar nombres. */
export function normNombre(v: string | null | undefined): string {
  return (v ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function construir(): Map<string, Entrada> {
  const m = new Map<string, Entrada>();
  for (const [area, usuarios] of Object.entries(POR_AREA) as [Area, string[]][]) {
    for (const u of usuarios) {
      const email = `${u}${DOMINIO}`;
      const previo = m.get(email);
      if (previo?.perfil === "supervisor") previo.areas.push(area);
      else m.set(email, { perfil: "supervisor", areas: [area] });
    }
  }
  for (const u of ADQUISICIONES) m.set(`${u}${DOMINIO}`, { perfil: "adquisiciones" });
  return m;
}

const USUARIOS = construir();

export type PerfilUsuario = { perfil: Perfil; areas: Area[]; admin: boolean };

/** Perfil y áreas permitidas de un correo, o null si no tiene acceso. */
export function perfilDeEmail(email: string | null | undefined): PerfilUsuario | null {
  const correo = (email ?? "").toLowerCase();
  if (ADMINS.some((u) => `${u}${DOMINIO}` === correo)) {
    return { perfil: "adquisiciones", areas: TODAS_LAS_AREAS, admin: true };
  }
  const e = USUARIOS.get(correo);
  if (!e) return null;
  return e.perfil === "adquisiciones"
    ? { perfil: "adquisiciones", areas: [], admin: false }
    : { perfil: "supervisor", areas: e.areas, admin: false };
}

/**
 * Nombres (normalizados) de los solicitantes cuyos pedidos puede ver este correo en
 * «Pedidos del Área», o null si ve todos los de su área (admin, jefaturas, sin nombre).
 */
export function nombresPropios(email: string | null | undefined): Set<string> | null {
  const u = perfilDeEmail(email);
  if (!u || u.admin || u.perfil !== "supervisor") return null;
  const local = (email ?? "").toLowerCase().replace(DOMINIO, "");
  const nombres = PROPIOS[local];
  if (!nombres || nombres === "area") return null;
  return new Set(nombres.map(normNombre));
}

/** ¿El pedido de este solicitante lo ve quien tiene estos nombres propios (null = todos)? */
export function esDeSolicitante(propios: Set<string> | null, solicitante: string): boolean {
  return propios === null || propios.has(normNombre(solicitante));
}

export type FilaUsuario = {
  email: string;
  perfil: "admin" | "adquisiciones" | "supervisor";
  areas: Area[];
  /** "todo": ve todos los pedidos; "area": todos los de su área; "propios": solo los suyos. */
  ve: "todo" | "area" | "propios";
  /** Nombres con los que se le reconocen sus pedidos (solo si ve "propios"). */
  nombres: string[];
};

/** Todas las cuentas con acceso, para la pantalla de administración de usuarios. */
export function listaUsuarios(): FilaUsuario[] {
  const filas: FilaUsuario[] = [];
  for (const u of ADMINS) {
    filas.push({ email: `${u}${DOMINIO}`, perfil: "admin", areas: TODAS_LAS_AREAS, ve: "todo", nombres: [] });
  }
  for (const u of ADQUISICIONES) {
    filas.push({ email: `${u}${DOMINIO}`, perfil: "adquisiciones", areas: [], ve: "todo", nombres: [] });
  }
  const supervisores = [...USUARIOS.entries()]
    .filter(([, e]) => e.perfil === "supervisor")
    .sort(([a], [b]) => a.localeCompare(b));
  for (const [email, e] of supervisores) {
    if (e.perfil !== "supervisor") continue;
    const propios = PROPIOS[email.replace(DOMINIO, "")];
    filas.push({
      email,
      perfil: "supervisor",
      areas: e.areas,
      ve: Array.isArray(propios) ? "propios" : "area",
      nombres: Array.isArray(propios) ? propios : [],
    });
  }
  return filas;
}

/**
 * Áreas (etiquetas de la hoja Pedidos) a las que puede enviar pedidos un
 * correo, o null si no tiene restricción. Quien pertenece a Servicio Técnico
 * solo puede pedir para sus propias áreas (y por tanto solo para sus centros
 * de negocio); el resto de las cuentas no tiene límite.
 */
export function areasParaEnviar(email: string | null | undefined): string[] | null {
  const u = perfilDeEmail(email);
  if (!u || u.admin || u.perfil !== "supervisor") return null;
  if (!u.areas.includes("servicio-tecnico")) return null;
  return u.areas.map((a) => areaLabel(a));
}
