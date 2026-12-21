import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { actualizarArticuloEnCatalogo, getArticulos } from "@/lib/articulos";
import { haySesion } from "@/lib/auth";
import {
  ambienteDefontana,
  categoriasArticulo,
  modificarArticulo,
  unidadesArticulo,
} from "@/lib/defontana";

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const normalizar = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

function error(mensaje: string, status = 400) {
  return NextResponse.json({ error: mensaje }, { status });
}

/**
 * Modifica nombre, unidad y/o categoría de un artículo existente en Defontana y corrige su fila
 * en el catálogo. El código del artículo no cambia. Body: { codigo, nombre, unidad, categoriaId }.
 */
export async function POST(request: Request) {
  if (!(await haySesion())) return error("No autorizado.", 401);
  let body: { codigo?: unknown; nombre?: unknown; unidad?: unknown; categoriaId?: unknown };
  try {
    body = await request.json();
  } catch {
    return error("JSON inválido");
  }
  const codigo = str(body.codigo);
  const nombre = str(body.nombre).toUpperCase();
  const unidad = str(body.unidad);
  const categoriaId = Number(body.categoriaId);
  if (!codigo) return error("Falta el código del artículo.");
  if (!nombre) return error("El artículo necesita un nombre.");

  try {
    const [categorias, unidades, catalogo] = await Promise.all([
      categoriasArticulo(),
      unidadesArticulo(),
      getArticulos({ fresco: true }),
    ]);
    const categoria = categorias.find((c) => c.id === categoriaId);
    if (!categoria) return error("Elige la categoría del artículo.");
    if (!unidades.some((u) => u.codigo === unidad)) return error("Elige la unidad del artículo.");
    const igual = catalogo.find(
      (a) => a.codigo !== codigo && normalizar(a.nombre) === normalizar(nombre)
    );
    if (igual) return error(`Ya existe otro artículo con ese nombre: ${igual.codigo}.`, 409);

    await modificarArticulo({ codigo, nombre, unidad, categoriaId });

    // La hoja del catálogo es la real: un artículo de pruebas no se anota en ella.
    let catalogoAlDia = true;
    if (ambienteDefontana() === "produccion") {
      try {
        catalogoAlDia = await actualizarArticuloEnCatalogo({
          codigo,
          nombre,
          categoriaId,
          categoria: categoria.nombre,
          unidad,
        });
        revalidatePath("/api/articulos");
      } catch {
        catalogoAlDia = false;
      }
    }
    return NextResponse.json({ codigo, nombre, catalogoAlDia });
  } catch (err) {
    return error(err instanceof Error ? err.message : "Error desconocido", 502);
  }
}
