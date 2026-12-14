"use client";

import { useEffect, useMemo, useState } from "react";

type ArticuloCatalogo = { codigo: string; nombre: string; categoria: string };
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

/** Botón de Gestión de Pedidos para crear un artículo en Defontana sin pasar por un pedido. */
export default function BotonCrearArticulo() {
  const [abierto, setAbierto] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setAbierto(true)}
        title="Crear un artículo nuevo en Defontana"
        className="inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-semibold text-primary shadow-sm transition-colors hover:bg-muted"
      >
        <span aria-hidden>＋</span>
        Crear artículo
      </button>
      {abierto && <DialogoCrearArticulo onCerrar={() => setAbierto(false)} />}
    </>
  );
}

export function DialogoCrearArticulo({
  onCerrar,
  solicitud,
  linea,
  onCreado,
}: {
  onCerrar: () => void;
  /** Solicitud que se está atendiendo: precarga los datos y se marca como creada. */
  solicitud?: { id: string; nombre: string; unidad: string };
  /**
   * Línea «por crear» de un pedido: el artículo se crea y la línea toma el código
   * nueva; el diálogo se cierra solo.
   */
  linea?: { pedidoId: string; fila: number; nombre: string; unidad: string };
  onCreado?: (r: { codigo: string; categoria: string; nombre: string; unidad: string }) => void;
}) {
  const [listas, setListas] = useState<Listas | null>(null);
  const [catalogo, setCatalogo] = useState<ArticuloCatalogo[]>([]);
  const [nombre, setNombre] = useState(solicitud?.nombre ?? linea?.nombre ?? "");
  const [catId, setCatId] = useState("");
  const [unidad, setUnidad] = useState(solicitud?.unidad ?? linea?.unidad ?? "UN");
  const [creando, setCreando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [creado, setCreado] = useState<{ codigo: string; nombre: string } | null>(null);
  const [cargado, setCargado] = useState(false);
  const [previa, setPrevia] = useState<{ catId: string; codigo: string | null } | null>(null);
  const [copiado, setCopiado] = useState<string | null>(null);

  // Se vuelve a pedir al crear uno, porque el siguiente código cambia.
  useEffect(() => {
    if (!catId) return;
    let vigente = true;
    fetch(`/api/articulos/crear?categoriaId=${catId}`)
      .then((r) => r.json())
      .then((d) => vigente && setPrevia({ catId, codigo: d.codigo ?? null }))
      .catch(() => vigente && setPrevia({ catId, codigo: null }));
    return () => {
      vigente = false;
    };
  }, [catId, creado]);

  // Se carga una sola vez, al montarse el diálogo (ref estable).
  const [montar] = useState(() => (nodo: HTMLDivElement | null) => {
    if (!nodo) return;
    nodo.querySelector("input")?.focus();
    fetch("/api/pedidos/oc/crear")
      .then((r) => r.json())
      .then((d) => {
        if (!d.categorias) throw new Error(d.error);
        const unidades: Listas["unidades"] = d.unidades ?? [];
        // La unidad que escribió el solicitante puede no existir en Defontana.
        setUnidad((u) => (unidades.some((x) => x.codigo === u) ? u : "UN"));
        setListas({ categorias: d.categorias, unidades, ambiente: d.ambiente });
      })
      .catch(() => setError("No se pudieron cargar las categorías de Defontana."));
    fetch("/api/articulos")
      .then((r) => r.json())
      .then((d) => {
        const grupos: { categoria: string; articulos: ArticuloCatalogo[] }[] = d.categorias ?? [];
        setCatalogo(grupos.flatMap((g) => g.articulos));
        setCargado(true);
      })
      .catch(() => {});
  });

  const parecidos = useMemo(() => {
    const palabras = normalizar(nombre)
      .split(" ")
      .filter((p) => p.length > 1);
    if (palabras.length === 0) return [];
    return catalogo
      .filter((a) => {
        const n = normalizar(a.nombre);
        return palabras.every((p) => n.includes(p));
      })
      .slice(0, 12);
  }, [nombre, catalogo]);
  const exacto = catalogo.find((a) => normalizar(a.nombre) === normalizar(nombre));

  function usarCategoriaDe(nombreCategoria: string) {
    const c = listas?.categorias.find((x) => normalizar(x.nombre) === normalizar(nombreCategoria));
    if (c) setCatId(String(c.id));
  }

  async function crear(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!nombre.trim()) return setError("El artículo necesita un nombre.");
    if (!catId) return setError("Elige la categoría: un artículo no se crea sin categoría.");
    setCreando(true);
    try {
      if (linea) {
        const res = await fetch("/api/pedidos/modificar", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            accion: "crearArticulo",
            pedidoId: linea.pedidoId,
            fila: linea.fila,
            nombre,
            unidad,
            categoriaId: Number(catId),
          }),
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(d.error || "No se pudo crear el artículo.");
        onCreado?.({ codigo: d.codigo, categoria: d.categoria, nombre: nombre.toUpperCase(), unidad });
        onCerrar();
        return;
      }
      const res = await fetch("/api/articulos/crear", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nombre, categoriaId: Number(catId), unidad, solicitudId: solicitud?.id }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "No se pudo crear el artículo.");
      setCreado({ codigo: d.codigo, nombre: d.nombre });
      setCatalogo((c) => [...c, { codigo: d.codigo, nombre: d.nombre, categoria: "" }]);
      setNombre("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error de red.");
    } finally {
      setCreando(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-primary/50 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !creando) onCerrar();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !creando) onCerrar();
      }}
    >
      <div
        ref={montar}
        role="dialog"
        aria-modal="true"
        aria-label="Crear artículo"
        className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl bg-card p-5 shadow-2xl"
      >
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-base font-extrabold uppercase tracking-wide text-primary">
            Crear artículo
          </h3>
          <button
            type="button"
            onClick={onCerrar}
            disabled={creando}
            aria-label="Cerrar"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"
          >
            ✕
          </button>
        </div>

        {listas && listas.ambiente !== "produccion" && (
          <p className="mt-2 rounded-lg bg-warning-surface px-3 py-2 text-xs font-semibold text-warning">
            Ambiente de PRUEBAS (replapi): el artículo no queda en el catálogo real.
          </p>
        )}
        {creado && (
          <div
            role="status"
            className="mt-2 flex items-center justify-between gap-3 rounded-lg border border-success px-3 py-2 text-success"
          >
            <p className="text-sm font-semibold">
              ✓ Artículo creado
              <span className="block text-2xl font-extrabold tabular-nums">{creado.codigo}</span>
              <span className="block text-xs">{creado.nombre}</span>
            </p>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard
                  .writeText(creado.codigo)
                  .then(() => setCopiado(creado.codigo))
                  .catch(() => {});
              }}
              className="shrink-0 rounded-lg border border-success px-3 py-1.5 text-xs font-bold"
            >
              {copiado === creado.codigo ? "Copiado ✓" : "Copiar código"}
            </button>
          </div>
        )}

        <form onSubmit={crear} className="mt-3 space-y-3">
          <label className="block">
            <span className={labelClass}>Nombre</span>
            <input
              className={fieldClass}
              value={nombre}
              onChange={(e) => setNombre(e.target.value.toUpperCase())}
              placeholder="Nombre del artículo nuevo…"
            />
          </label>
          {parecidos.length > 0 && (
            <div>
              <span className={labelClass}>Ya existen parecidos (toca uno para usar su categoría)</span>
              <ul className="max-h-40 divide-y divide-border overflow-y-auto rounded-lg border border-border text-xs">
                {parecidos.map((a) => (
                  <li key={a.codigo}>
                    <button
                      type="button"
                      onClick={() => usarCategoriaDe(a.categoria)}
                      className="flex w-full items-start justify-between gap-2 px-2 py-1.5 text-left hover:bg-muted"
                    >
                      <span className="text-card-foreground">
                        <b>{a.codigo}</b> {a.nombre}
                      </span>
                      <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-semibold text-primary">
                        {a.categoria || "Recién creado"}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {exacto && (
            <p className="text-xs font-semibold text-destructive">
              Ya existe con ese nombre: {exacto.codigo}. Cambia el nombre para crear otro.
            </p>
          )}
          <label className="block">
            <span className={labelClass}>Categoría (obligatoria)</span>
            <select
              className={fieldClass}
              value={catId}
              onChange={(e) => setCatId(e.target.value)}
              disabled={!listas}
            >
              <option value="">{listas ? "Elige una categoría…" : "Cargando…"}</option>
              {listas?.categorias.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nombre}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className={labelClass}>Unidad</span>
            <select
              className={fieldClass}
              value={unidad}
              onChange={(e) => setUnidad(e.target.value)}
              disabled={!listas}
            >
              {listas?.unidades.map((u) => (
                <option key={u.codigo} value={u.codigo}>
                  {u.codigo} · {u.nombre}
                </option>
              ))}
            </select>
          </label>
          {catId && (
            <div className="rounded-lg border border-border bg-muted/40 px-3 py-2">
              <span className={labelClass}>Código que le tocará</span>
              <span className="text-lg font-extrabold tabular-nums text-primary">
                {previa?.catId !== catId ? "Calculando…" : (previa.codigo ?? "No disponible")}
              </span>
              <span className="block text-[11px] text-muted-foreground">
                Se confirma al crear: si Defontana ya lo tiene ocupado, toma el siguiente.
              </span>
            </div>
          )}
          {error && (
            <p role="alert" className="text-sm font-semibold text-destructive">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={creando || !listas || !cargado || !nombre.trim() || Boolean(exacto)}
            className="inline-flex h-9 items-center rounded-lg bg-primary px-3 text-sm font-bold text-primary-foreground disabled:opacity-60"
          >
            {creando ? "Creando…" : linea ? "Crear y poner en el pedido" : "Crear en Defontana"}
          </button>
        </form>
      </div>
    </div>
  );
}
