"use client";

import { useMemo, useState } from "react";

type Articulo = { codigo: string; nombre: string; categoria: string; categoriaId: string; unidad: string };
type Listas = {
  categorias: { id: number; nombre: string }[];
  unidades: { codigo: string; nombre: string }[];
  ambiente: string;
};

const fieldClass =
  "h-9 w-full rounded-lg border border-border bg-card px-3 text-sm text-card-foreground shadow-sm outline-none transition-colors focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/40 disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground";
const labelClass =
  "mb-0.5 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground";

const normalizar = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

/** Botón de Gestión de Pedidos para corregir nombre, unidad o categoría de un artículo ya creado. */
export default function BotonEditarArticulo() {
  const [abierto, setAbierto] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setAbierto(true)}
        title="Corregir el nombre, la unidad o la categoría de un artículo ya creado"
        className="inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-semibold text-primary shadow-sm transition-colors hover:bg-muted"
      >
        <span aria-hidden>✎</span>
        Editar artículo
      </button>
      {abierto && <DialogoEditarArticulo onCerrar={() => setAbierto(false)} />}
    </>
  );
}

function DialogoEditarArticulo({ onCerrar }: { onCerrar: () => void }) {
  const [listas, setListas] = useState<Listas | null>(null);
  const [catalogo, setCatalogo] = useState<Articulo[]>([]);
  const [busca, setBusca] = useState("");
  const [sel, setSel] = useState<Articulo | null>(null);
  const [nombre, setNombre] = useState("");
  const [catId, setCatId] = useState("");
  const [unidad, setUnidad] = useState("UN");
  const [guardando, setGuardando] = useState(false);
  const [error, aviso] = useState<string | null>(null);
  const [listo, setListo] = useState<string | null>(null);

  const [montar] = useState(() => (nodo: HTMLDivElement | null) => {
    if (!nodo) return;
    nodo.querySelector("input")?.focus();
    fetch("/api/pedidos/oc/crear")
      .then((r) => r.json())
      .then((d) => {
        if (!d.categorias) throw new Error(d.error);
        setListas({ categorias: d.categorias, unidades: d.unidades ?? [], ambiente: d.ambiente });
      })
      .catch(() => aviso("No se pudieron cargar las categorías de Defontana."));
    fetch("/api/articulos")
      .then((r) => r.json())
      .then((d) => {
        const grupos: { categoriaId: string; categoria: string; articulos: Articulo[] }[] = d.categorias ?? [];
        setCatalogo(
          grupos.flatMap((g) =>
            g.articulos.map((a) => ({ ...a, categoria: g.categoria, categoriaId: a.categoriaId || g.categoriaId }))
          )
        );
      })
      .catch(() => aviso("No se pudo cargar el catálogo de artículos."));
  });

  const resultados = useMemo(() => {
    const palabras = normalizar(busca).split(" ").filter(Boolean);
    if (palabras.length === 0) return [];
    return catalogo
      .filter((a) => {
        const t = normalizar(`${a.codigo} ${a.nombre}`);
        return palabras.every((p) => t.includes(p));
      })
      .slice(0, 15);
  }, [busca, catalogo]);

  function elegir(a: Articulo) {
    setSel(a);
    setNombre(a.nombre);
    setCatId(a.categoriaId);
    setUnidad(a.unidad || "UN");
    setListo(null);
    aviso(null);
  }

  const sinCambios =
    !!sel && nombre.trim().toUpperCase() === sel.nombre && catId === sel.categoriaId && unidad === sel.unidad;
  const cambiaCategoria = !!sel && catId !== sel.categoriaId;

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    if (!sel) return;
    aviso(null);
    setGuardando(true);
    try {
      const res = await fetch("/api/articulos/modificar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ codigo: sel.codigo, nombre, unidad, categoriaId: Number(catId) }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "No se pudo modificar el artículo.");
      const cat = listas?.categorias.find((c) => String(c.id) === catId)?.nombre ?? sel.categoria;
      const nuevo = { ...sel, nombre: d.nombre, categoriaId: catId, categoria: cat, unidad };
      setCatalogo((c) => c.map((a) => (a.codigo === sel.codigo ? nuevo : a)));
      setSel(nuevo);
      setListo(
        d.catalogoAlDia === false
          ? `Artículo ${sel.codigo} modificado en Defontana. El catálogo de la app lo mostrará tras «Actualizar artículos».`
          : `Artículo ${sel.codigo} modificado.`
      );
    } catch (err) {
      aviso(err instanceof Error ? err.message : "Error de red.");
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-primary/50 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !guardando) onCerrar();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !guardando) onCerrar();
      }}
    >
      <div
        ref={montar}
        role="dialog"
        aria-modal="true"
        aria-label="Editar artículo"
        className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl bg-card p-5 shadow-2xl"
      >
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-base font-extrabold uppercase tracking-wide text-primary">Editar artículo</h3>
          <button
            type="button"
            onClick={onCerrar}
            disabled={guardando}
            aria-label="Cerrar"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"
          >
            ✕
          </button>
        </div>

        {listas && listas.ambiente !== "produccion" && (
          <p className="mt-2 rounded-lg bg-warning-surface px-3 py-2 text-xs font-semibold text-warning">
            Ambiente de PRUEBAS (replapi): el cambio no toca el catálogo real.
          </p>
        )}

        <label className="mt-3 block">
          <span className={labelClass}>Buscar por nombre o código</span>
          <input
            className={fieldClass}
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Ej. toldo, EPGN0089…"
          />
        </label>
        {resultados.length > 0 && !sel && (
          <ul className="mt-2 max-h-48 divide-y divide-border overflow-y-auto rounded-lg border border-border text-xs">
            {resultados.map((a) => (
              <li key={a.codigo}>
                <button
                  type="button"
                  onClick={() => elegir(a)}
                  className="flex w-full items-start justify-between gap-2 px-2 py-1.5 text-left hover:bg-muted"
                >
                  <span className="text-card-foreground">
                    <b>{a.codigo}</b> {a.nombre}
                  </span>
                  <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-semibold text-primary">
                    {a.categoria}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}

        {sel && (
          <form onSubmit={guardar} className="mt-3 space-y-3">
            <div className="flex items-center justify-between rounded-lg border border-border bg-muted/40 px-3 py-2">
              <span className="text-lg font-extrabold tabular-nums text-primary">{sel.codigo}</span>
              <button
                type="button"
                onClick={() => {
                  setSel(null);
                  setListo(null);
                }}
                className="text-xs font-semibold text-primary underline"
              >
                Elegir otro
              </button>
            </div>
            <label className="block">
              <span className={labelClass}>Nombre</span>
              <input className={fieldClass} value={nombre} onChange={(e) => setNombre(e.target.value.toUpperCase())} />
            </label>
            <label className="block">
              <span className={labelClass}>Categoría</span>
              <select className={fieldClass} value={catId} onChange={(e) => setCatId(e.target.value)} disabled={!listas}>
                {listas?.categorias.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nombre}
                  </option>
                ))}
              </select>
            </label>
            {cambiaCategoria && (
              <p className="text-xs font-semibold text-warning">
                El código {sel.codigo} no cambia aunque cambies la categoría.
              </p>
            )}
            <label className="block">
              <span className={labelClass}>Unidad</span>
              <select className={fieldClass} value={unidad} onChange={(e) => setUnidad(e.target.value)} disabled={!listas}>
                {listas?.unidades.map((u) => (
                  <option key={u.codigo} value={u.codigo}>
                    {u.codigo} · {u.nombre}
                  </option>
                ))}
              </select>
            </label>
            {listo && (
              <p role="status" className="text-sm font-semibold text-success">
                ✓ {listo}
              </p>
            )}
            <button
              type="submit"
              disabled={guardando || !listas || !nombre.trim() || sinCambios}
              className="inline-flex h-9 items-center rounded-lg bg-primary px-3 text-sm font-bold text-primary-foreground disabled:opacity-60"
            >
              {guardando ? "Guardando…" : "Guardar cambios en Defontana"}
            </button>
          </form>
        )}
        {error && (
          <p role="alert" className="mt-3 text-sm font-semibold text-destructive">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
