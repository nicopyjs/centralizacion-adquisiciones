import { categoriasArticulo, productosActivos } from "./defontana";
import {
  appendRows,
  articulosSheetId,
  asegurarFilas,
  batchWriteRanges,
  getFirstSheetTitle,
  conCacheCorta,
  invalidarCacheCorta,
  readRange,
  writeRange,
} from "./google-sheets";

export type Articulo = {
  codigo: string;
  nombre: string;
  categoriaId: string;
  categoria: string;
  unidad: string;
};

export type CategoriaConArticulos = {
  categoriaId: string;
  categoria: string;
  articulos: Articulo[];
};

// Índices de columna según la hoja de artículos.
const COL = {
  codigo: 0, // A  Código
  nombre: 1, // B  Nombre
  categoriaId: 2, // C  Categoría ID
  categoria: 3, // D  Categoría
  activo: 6, // G  Activo (S/N)
  unidad: 8, // I  Unidad
  disponibleVenta: 14, // O  Disponible Venta (SI/NO)
};

function norm(v: string | undefined): string {
  return (v ?? "").trim();
}

/**
 * Anota en la hoja del catálogo un artículo recién creado en Defontana. La hoja
 * la rehace el Apps Script una vez al día con lo que hay en Defontana; mientras
 * tanto, esta fila hace que el artículo aparezca de inmediato. Si el Apps Script
 * agrega en vez de reemplazar, `getArticulos` descarta el código repetido.
 */
export async function agregarArticuloAlCatalogo(a: {
  codigo: string;
  nombre: string;
  categoriaId: number;
  categoria: string;
  unidad: string;
}): Promise<void> {
  const id = articulosSheetId();
  const sheetTitle = await getFirstSheetTitle(id);
  const fila: string[] = new Array(9).fill("");
  fila[COL.codigo] = a.codigo;
  fila[COL.nombre] = a.nombre;
  fila[COL.categoriaId] = String(a.categoriaId);
  fila[COL.categoria] = a.categoria;
  fila[COL.activo] = "S";
  fila[COL.unidad] = a.unidad;
  await appendRows(id, sheetTitle, [fila]);
  invalidarCacheCorta("articulos");
}

/** Corrige en la hoja del catálogo la fila de un artículo ya modificado en Defontana. */
export async function actualizarArticuloEnCatalogo(a: {
  codigo: string;
  nombre: string;
  categoriaId: number;
  categoria: string;
  unidad: string;
}): Promise<boolean> {
  const id = articulosSheetId();
  const sheetTitle = await getFirstSheetTitle(id);
  const col = await readRange(id, `${sheetTitle}!A2:A`);
  const i = col.findIndex((f) => norm(f[0]) === a.codigo);
  if (i < 0) return false; // lo trae la próxima actualización del catálogo
  const fila = i + 2;
  await batchWriteRanges(id, [
    { range: `${sheetTitle}!B${fila}:D${fila}`, values: [[a.nombre, a.categoriaId, a.categoria]] },
    { range: `${sheetTitle}!I${fila}`, values: [[a.unidad]] },
  ]);
  invalidarCacheCorta("articulos");
  return true;
}

/** Lee la hoja de artículos y devuelve los artículos activos. */
export async function getArticulos(opts: { fresco?: boolean } = {}): Promise<Articulo[]> {
  // Para mostrar el catálogo basta una lectura de hasta 60 s; para decidir (código nuevo, ¿existe?) se pide `fresco`.
  if (opts.fresco) return leerArticulos();
  return conCacheCorta("articulos", 60_000, leerArticulos);
}

async function leerArticulos(): Promise<Articulo[]> {
  const id = articulosSheetId();
  const sheetTitle = await getFirstSheetTitle(id);
  const rows = await readRange(id, `${sheetTitle}!A2:O`);

  const articulos: Articulo[] = [];
  const vistos = new Set<string>();
  for (const row of rows) {
    const codigo = norm(row[COL.codigo]);
    const nombre = norm(row[COL.nombre]);
    if (!codigo || !nombre || vistos.has(codigo)) continue;
    vistos.add(codigo);

    const activo = norm(row[COL.activo]).toUpperCase();
    if (activo && activo !== "S" && activo !== "SI") continue;

    articulos.push({
      codigo,
      nombre,
      categoriaId: norm(row[COL.categoriaId]),
      categoria: norm(row[COL.categoria]) || "Sin categoría",
      unidad: norm(row[COL.unidad]) || "UN",
    });
  }

  articulos.sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
  return articulos;
}

/** Agrupa los artículos por categoría, ordenados alfabéticamente. */
export async function getCategoriasConArticulos(): Promise<
  CategoriaConArticulos[]
> {
  const articulos = await getArticulos();
  const mapa = new Map<string, CategoriaConArticulos>();

  for (const art of articulos) {
    const key = art.categoria;
    let grupo = mapa.get(key);
    if (!grupo) {
      grupo = {
        categoriaId: art.categoriaId,
        categoria: art.categoria,
        articulos: [],
      };
      mapa.set(key, grupo);
    }
    grupo.articulos.push(art);
  }

  return [...mapa.values()].sort((a, b) =>
    a.categoria.localeCompare(b.categoria, "es")
  );
}

const HOJA_CATALOGO = "Articulos";

const ENCABEZADOS = [
  "Código", "Nombre", "Categoría ID", "Categoría", "Código Externo",
  "Código Interno", "Activo", "Tipo", "Unidad", "Moneda", "Precio Venta",
  "Stock Total", "Usa Lotes", "Usa Series", "Disponible Venta",
  "Fecha Creación", "Descripción Detallada", "Comentario",
];

/**
 * Rehace la hoja del catálogo con lo que hay en Defontana, con las mismas
 * columnas que escribe el Apps Script diario. Devuelve cuántos artículos quedaron.
 */
export async function actualizarCatalogo(): Promise<{ total: number; nuevos: number }> {
  const [productos, categorias] = await Promise.all([productosActivos(), categoriasArticulo()]);
  const nombreCategoria = new Map(categorias.map((c) => [c.id, c.nombre]));

  const id = articulosSheetId();
  const anteriores = await readRange(id, `${HOJA_CATALOGO}!A:R`);
  const codigosAntes = new Set(anteriores.slice(1).map((f) => norm(f[COL.codigo])));
  // Una caída brusca huele a respuesta defectuosa: mejor no borrar el catálogo.
  if (productos.length < (anteriores.length - 1) / 2) {
    throw new Error(
      `Defontana entregó solo ${productos.length} artículos y la hoja tiene ${anteriores.length - 1}. No se actualizó.`
    );
  }

  const filas: (string | number)[][] = productos.map((p) => [
    p.code || "",
    p.name || "",
    p.categoryID ?? "",
    nombreCategoria.get(p.categoryID ?? -1) || "(categoría desconocida)",
    p.externalCode || "",
    p.internalCode || "",
    p.active || "",
    p.type || "",
    p.unit || "",
    p.coinID || "",
    p.sellPrice ?? "",
    p.stock ?? "",
    p.usesLotes ? "SI" : "NO",
    p.usesSeries ? "SI" : "NO",
    p.availableSale ? "SI" : "NO",
    p.creationDate || "",
    p.detailedDescription || "",
    p.comment || "",
  ]);
  const tabla = [ENCABEZADOS, ...filas];
  // Las filas que sobran de antes se sobrescriben en blanco, en la misma escritura.
  while (tabla.length < anteriores.length) tabla.push(ENCABEZADOS.map(() => ""));

  await asegurarFilas(id, HOJA_CATALOGO, tabla.length);
  await writeRange(id, `${HOJA_CATALOGO}!A1:R${tabla.length}`, tabla, "RAW");
  const ahora = new Date().toLocaleString("sv-SE", { timeZone: "America/Santiago" });
  await writeRange(id, `${HOJA_CATALOGO}!T1:U1`, [["Última actualización:", ahora]]);

  return {
    total: filas.length,
    nuevos: productos.filter((p) => !codigosAntes.has((p.code ?? "").trim())).length,
  };
}
