import { db } from "@/lib/chat";
import { readRange } from "@/lib/google-sheets";

/**
 * Lista de proveedores (exportada de Defontana a una planilla compartida con la cuenta de
 * servicio). Sirve para buscar proveedores por nombre o RUT. Solo servidor.
 */
const SHEET_POR_DEFECTO = "1vjs3n2bcQYWlyOSX-dE0_4Y2EAUXjzRSU0PtK4q91CY";
const CLAVE = "proveedores-maestro:v1";
const TTL_SEGUNDOS = 6 * 3600;

export type ProveedorMaestro = {
  rut: string;
  nombre: string;
  giro: string;
  condicionPago: string;
};

/** «05.861.121-2» → «58611212» (sin puntos, guion ni ceros a la izquierda; K en mayúscula). */
export const rutClave = (rut: string) => rut.replace(/[^0-9kK]/g, "").replace(/^0+/, "").toUpperCase();

const sinTildes = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

async function leer(): Promise<ProveedorMaestro[]> {
  const id = process.env.PROVEEDORES_SHEET_ID || SHEET_POR_DEFECTO;
  // A legalCode, B fileID, C name, D–E apellidos, F business, … I paymentConditionId, … K active
  const filas = await readRange(id, "'Proveedores'!A2:K");
  const res: ProveedorMaestro[] = [];
  for (const f of filas) {
    const rut = (f[0] ?? "").trim();
    const nombre = [f[2], f[3], f[4]].map((x) => (x ?? "").trim()).filter(Boolean).join(" ");
    if (!rut || !nombre) continue;
    if ((f[10] ?? "").trim().toUpperCase() === "N") continue; // inactivo
    res.push({ rut, nombre, giro: (f[5] ?? "").trim(), condicionPago: (f[8] ?? "").trim() });
  }
  if (res.length === 0) throw new Error("La planilla de proveedores vino vacía.");
  return res;
}

export async function leerProveedores(): Promise<ProveedorMaestro[]> {
  try {
    const g = await db().get<ProveedorMaestro[]>(CLAVE);
    if (g?.length) return g;
  } catch {
    // sin caché: se lee la planilla
  }
  const lista = await leer();
  await db().set(CLAVE, lista, { ex: TTL_SEGUNDOS }).catch(() => {});
  return lista;
}

/** Busca por nombre (todas las palabras, sin tildes ni mayúsculas) o por RUT. */
export async function buscarProveedores(q: string, limite = 8): Promise<ProveedorMaestro[]> {
  const lista = await leerProveedores();
  const palabras = sinTildes(q).split(/\s+/).filter(Boolean);
  const rutQ = q.replace(/[^0-9kK]/g, "").toUpperCase();
  if (palabras.length === 0) return [];
  const hallados = lista.filter((p) => {
    const nom = sinTildes(p.nombre);
    if (palabras.every((w) => nom.includes(w))) return true;
    return rutQ.length >= 3 && rutClave(p.rut).includes(rutQ.replace(/^0+/, ""));
  });
  // Primero los que empiezan con lo escrito.
  const ini = sinTildes(q).trim();
  hallados.sort((a, b) => Number(sinTildes(b.nombre).startsWith(ini)) - Number(sinTildes(a.nombre).startsWith(ini)) || a.nombre.localeCompare(b.nombre));
  return hallados.slice(0, limite);
}

export async function proveedorPorRut(rut: string): Promise<ProveedorMaestro | undefined> {
  const k = rutClave(rut);
  return (await leerProveedores()).find((p) => rutClave(p.rut) === k);
}

/** «05861121-2» o «058611212» → «5.861.121-2» (formato que usa la API, sin ceros a la izquierda). */
export function rutFormateado(rut: string): string {
  const k = rutClave(rut);
  if (k.length < 2) return rut;
  const cuerpo = k.slice(0, -1).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${cuerpo}-${k.slice(-1)}`;
}
