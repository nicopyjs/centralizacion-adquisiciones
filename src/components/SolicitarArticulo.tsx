"use client";

import { useState } from "react";
import type { SolicitudArticulo } from "@/lib/solicitudes-articulo";

const fieldClass =
  "h-9 w-full rounded-lg border border-border bg-card px-3 text-sm text-card-foreground shadow-sm outline-none transition-colors focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/40";
const labelClass =
  "mb-0.5 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground";

/**
 * Diálogo del solicitante para pedir que se cree un artículo (con cotización) y
 * ver en qué van sus solicitudes. `onAgregar` pone en el pedido uno ya creado.
 */
export default function SolicitarArticulo({
  onCerrar,
  onAgregar,
  onAgregarPorCrear,
  enPedido = [],
}: {
  onCerrar: () => void;
  onAgregar: (codigo: string) => Promise<boolean>;
  /** Pone en el pedido el artículo aún no creado (queda «por crear»). */
  onAgregarPorCrear: (s: SolicitudArticulo) => void;
  /** Solicitudes que ya van en este pedido. */
  enPedido?: string[];
}) {
  const [mias, setMias] = useState<SolicitudArticulo[] | null>(null);
  const [nombre, setNombre] = useState("");
  const [unidad, setUnidad] = useState("UN");
  const [unidades, setUnidades] = useState<string[]>(["UN"]);
  const [detalle, setDetalle] = useState("");
  const [archivo, setArchivo] = useState<File | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const cargar = () =>
    fetch("/api/articulos/solicitudes", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => setMias(d.solicitudes ?? []))
      .catch(() => setMias([]));

  // Se carga una sola vez, al montarse el diálogo (ref estable).
  const [montar] = useState(() => (nodo: HTMLDivElement | null) => {
    if (!nodo) return;
    nodo.querySelector("input")?.focus();
    void cargar();
    // Las unidades que ya usan los artículos del catálogo.
    fetch("/api/articulos")
      .then((r) => r.json())
      .then((d) => {
        const grupos: { articulos: { unidad: string }[] }[] = d.categorias ?? [];
        const usadas = grupos.flatMap((g) => g.articulos.map((a) => a.unidad.toUpperCase()));
        setUnidades([...new Set(["UN", ...usadas])].sort((a, b) => a.localeCompare(b, "es")));
      })
      .catch(() => {});
  });

  async function enviar() {
    setError(null);
    setAviso(null);
    if (!nombre.trim()) return setError("Escribe el nombre del artículo.");
    if (!archivo) return setError("Adjunta la cotización.");
    setEnviando(true);
    try {
      const form = new FormData();
      form.set("nombre", nombre);
      form.set("unidad", unidad);
      form.set("detalle", detalle);
      form.set("archivo", archivo);
      const res = await fetch("/api/articulos/solicitudes", { method: "POST", body: form });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "No se pudo enviar la solicitud.");
      setAviso(
        d.correoEnviado
          ? "✓ Solicitud enviada a Diego. Te llegará un correo cuando el artículo esté creado."
          : "✓ Solicitud registrada, pero no salió el correo: avísale a Diego."
      );
      setNombre("");
      setDetalle("");
      setArchivo(null);
      await cargar();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error de red.");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-primary/50 p-4 backdrop-blur-[2px]"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !enviando) onCerrar();
      }}
    >
      <div
        ref={montar}
        role="dialog"
        aria-modal="true"
        aria-label="Pedir que creen un artículo"
        className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl bg-card p-5 shadow-2xl"
      >
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-base font-extrabold uppercase tracking-wide text-primary">
            Pedir un artículo nuevo
          </h3>
          <button
            type="button"
            onClick={onCerrar}
            disabled={enviando}
            aria-label="Cerrar"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"
          >
            ✕
          </button>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          Diego lo crea en Defontana. Puedes agregarlo ya a tu pedido como «por crear»: el pedido sale igual y el artículo se completa solo.
        </p>

        <div className="mt-3 space-y-3">
          <label className="block">
            <span className={labelClass}>Nombre del artículo</span>
            <input
              className={fieldClass}
              value={nombre}
              onChange={(e) => setNombre(e.target.value.toUpperCase())}
            />
          </label>
          <label className="block">
            <span className={labelClass}>Unidad</span>
            <select className={fieldClass} value={unidad} onChange={(e) => setUnidad(e.target.value)}>
              {unidades.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className={labelClass}>Detalle (opcional)</span>
            <input
              className={fieldClass}
              value={detalle}
              onChange={(e) => setDetalle(e.target.value)}
              placeholder="Marca, medida, para qué equipo…"
            />
          </label>
          <label className="block">
            <span className={labelClass}>Cotización (obligatoria, máx. 4 MB)</span>
            <input
              key={archivo ? "con" : "sin"}
              type="file"
              accept=".pdf,.png,.jpg,.jpeg,.xlsx,.xls,.docx,.doc"
              onChange={(e) => setArchivo(e.target.files?.[0] ?? null)}
              className="block w-full text-sm"
            />
            {archivo && <span className="text-xs text-muted-foreground">{archivo.name}</span>}
          </label>
          {error && (
            <p role="alert" className="text-sm font-semibold text-destructive">
              {error}
            </p>
          )}
          {aviso && (
            <p role="status" className="text-sm font-semibold text-success">
              {aviso}
            </p>
          )}
          <button
            type="button"
            onClick={() => void enviar()}
            disabled={enviando}
            className="inline-flex h-9 items-center rounded-lg bg-primary px-3 text-sm font-bold text-primary-foreground disabled:opacity-60"
          >
            {enviando ? "Enviando…" : "Enviar solicitud"}
          </button>
        </div>

        <div className="mt-5">
          <span className={labelClass}>Mis solicitudes</span>
          {mias === null ? (
            <p className="text-xs text-muted-foreground">Cargando…</p>
          ) : mias.length === 0 ? (
            <p className="text-xs text-muted-foreground">Aún no has pedido ninguno.</p>
          ) : (
            <ul className="divide-y divide-border rounded-lg border border-border text-xs">
              {mias.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-2 px-3 py-2">
                  <span>
                    <b className="block">{s.nombre}</b>
                    {s.estado === "pendiente" && (
                      <span className="text-warning">
                        {s.pedidoId ? `Va en el pedido ${s.pedidoId} · esperando creación` : "Esperando creación"}
                      </span>
                    )}
                    {s.estado === "creado" && <span className="text-success">Creado: {s.codigo}</span>}
                    {s.estado === "rechazado" && (
                      <span className="text-destructive">Rechazado: {s.motivo}</span>
                    )}
                  </span>
                  {s.estado === "pendiente" && !s.pedidoId && (
                    <button
                      type="button"
                      disabled={enPedido.includes(s.id)}
                      onClick={() => {
                        onAgregarPorCrear(s);
                        onCerrar();
                      }}
                      className="shrink-0 rounded-md bg-accent px-2 py-1 font-bold text-accent-foreground disabled:opacity-50"
                    >
                      {enPedido.includes(s.id) ? "Ya está en el pedido" : "Agregar al pedido (por crear)"}
                    </button>
                  )}
                  {s.estado === "creado" && s.codigo && (
                    <button
                      type="button"
                      onClick={async () => {
                        setError(null);
                        if (await onAgregar(s.codigo!)) onCerrar();
                        else setError(`No se pudo agregar ${s.codigo}: puede que aún no aparezca en el catálogo de esta página.`);
                      }}
                      className="shrink-0 rounded-md bg-accent px-2 py-1 font-bold text-accent-foreground"
                    >
                      Agregar al pedido
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
