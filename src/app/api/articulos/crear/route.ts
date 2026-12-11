import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { agregarArticuloAlCatalogo, getArticulos } from "@/lib/articulos";
import { haySesion } from "@/lib/auth";
import {
  ambienteDefontana,
  categoriaCreable,
  categoriasArticulo,
  codigoProbable,
  crearArticulo,
  unidadesArticulo,
} from "@/lib/defontana";

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const normalizar = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

function error(mensaje: string, status = 400) {
  return NextResponse.json({ error: mensaje }, { status });
}

/** GET ?categoriaId=n: código que debería tocarle a un artículo de esa categoría. */
export async function GET(request: Request) {
  if (!(await haySesion())) return error("No autorizado.", 401);
  const categoriaId = Number(new URL(request.url).searchParams.get("categoriaId"));
  try {
    const usados = new Set((await getArticulos()).map((a) => a.codigo));
    return NextResponse.json({ codigo: codigoProbable(categoriaId, usados) });
  } catch (err) {
    return error(err instanceof Error ? err.message : "Error desconocido", 502);
  }
}

/**
 * Crea un artículo en Defontana sin pasar por un pedido.
 * Body: { nombre, categoriaId, unidad }.
 */
export async function POST(request: Request) {
  if (!(await haySesion())) return error("No autorizado.", 401);
  let body: { nombre?: unknown; categoriaId?: unknown; unidad?: unknown };
  try {
    body = await request.json();
  } catch {
    return error("JSON inválido");
  }
  const nombre = str(body.nombre).toUpperCase();
  const unidad = str(body.unidad);
  const categoriaId = Number(body.categoriaId);
  if (!nombre) return error("El artículo necesita un nombre.");

  try {
    const [categorias, unidades, catalogo] = await Promise.all([
      categoriasArticulo(),
      unidadesArticulo(),
      getArticulos(),
    ]);
    const categoria = categorias.find((c) => c.id === categoriaId);
    if (!categoria || !categoriaCreable(categoriaId)) {
      return error("Elige la categoría: un artículo no se crea sin categoría.");
    }
    if (!unidades.some((u) => u.codigo === unidad)) return error("Elige la unidad del artículo.");
    const igual = catalogo.find((a) => normalizar(a.nombre) === normalizar(nombre));
    if (igual) return error(`Ya existe un artículo con ese nombre: ${igual.codigo}.`, 409);

    const usados = new Set(catalogo.map((a) => a.codigo));
    const codigo = await crearArticulo({ nombre, unidad, categoriaId, usados });
    // La hoja del catálogo es la real: un artículo de pruebas no se anota en ella.
    if (ambienteDefontana() === "produccion") {
      try {
        await agregarArticuloAlCatalogo({
          codigo,
          nombre,
          categoriaId,
          categoria: categoria.nombre,
          unidad,
        });
        revalidatePath("/api/articulos");
      } catch {
        // el artículo ya existe en Defontana: lo trae la próxima actualización
      }
    }
    return NextResponse.json({ codigo, nombre });
  } catch (err) {
    return error(err instanceof Error ? err.message : "Error desconocido", 502);
  }
}
