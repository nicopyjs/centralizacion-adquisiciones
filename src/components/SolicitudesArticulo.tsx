"use client";

import { useEffect, useState } from "react";
import { DialogoCrearArticulo } from "@/components/BotonCrearArticulo";
import type { SolicitudArticulo } from "@/lib/solicitudes-articulo";

/** Bandeja de Gestión de Pedidos con los artículos que piden crear. */
export default function SolicitudesArticulo() {
  const [lista, setLista] = useState<SolicitudArticulo[]>([]);
  const [abierto, setAbierto] = useState(false);
  const [creando, setCreando] = useState<SolicitudArticulo | null>(null);
  const [rechazando, setRechazando] = useState<string | null>(null);
  const [motivo, setMotivo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let vigente = true;
    fetch("/api/articulos/solicitudes?todas=1", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => vigente && d.solicitudes && setLista(d.solicitudes))
      .catch(() => {});
    return () => {
      vigente = false;
    };
  }, [version, abierto]);

  const pendientes = lista.filter((s) => s.estado === "pendiente");

  async function rechazar(id: string) {
    setError(null);
    const res = await fetch("/api/articulos/solicitudes", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, motivo }),
    }).catch(() => null);
    const d = await res?.json().catch(() => ({}));
    if (!res?.ok) return setError(d?.error || "No se pudo rechazar.");
    setRechazando(null);
    setMotivo("");
    setVersion((v) => v + 1);
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setAbierto(true)}
        title="Artículos que piden crear"
        className={`inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border px-3 text-sm font-semibold shadow-sm transition-colors hover:bg-muted ${
          pendientes.length ? "border-warning bg-warning-surface text-warning" : "border-border bg-card text-primary"
        }`}
      >
        Solicitudes de artículos
        {pendientes.length > 0 && (
          <span className="rounded-full bg-warning px-1.5 text-[11px] font-bold text-white">
            {pendientes.length}
          </span>
        )}
      </button>
      {abierto && (
        <div className="fixed inset-0 z-40 grid place-items-center bg-primary/50 p-4 backdrop-blur-[2px]">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Solicitudes de artículos"
            className="max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-card p-5 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-base font-extrabold uppercase tracking-wide text-primary">
                Solicitudes de artículos
              </h3>
              <button
                type="button"
                onClick={() => setAbierto(false)}
                aria-label="Cerrar"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"
              >
                ✕
              </button>
            </div>
            {error && (
              <p role="alert" className="mt-2 text-sm font-semibold text-destructive">
                {error}
              </p>
            )}
            {pendientes.length === 0 ? (
              <p className="mt-4 text-sm text-muted-foreground">No hay solicitudes pendientes.</p>
            ) : (
              <ul className="mt-3 space-y-3">
                {pendientes.map((s) => (
                  <li key={s.id} className="rounded-lg border border-border p-3 text-sm">
                    <b className="block">{s.nombre}</b>
                    <span className="block text-xs text-muted-foreground">
                      {s.solicitante} · {new Date(s.ts).toLocaleDateString("es-CL")} · unidad {s.unidad}
                    </span>
                    {s.detalle && <span className="block text-xs">{s.detalle}</span>}
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs font-bold">
                      <a
                        href={`/api/articulos/solicitudes?cotizacion=${s.id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="rounded-md border border-border px-2 py-1 text-accent"
                      >
                        Ver cotización
                      </a>
                      <button
                        type="button"
                        onClick={() => setCreando(s)}
                        className="rounded-md bg-primary px-2 py-1 text-primary-foreground"
                      >
                        Crear artículo
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRechazando(s.id);
                          setMotivo("");
                        }}
                        className="rounded-md border border-destructive px-2 py-1 text-destructive"
                      >
                        Rechazar
                      </button>
                    </div>
                    {rechazando === s.id && (
                      <div className="mt-2 flex gap-2">
                        <input
                          autoFocus
                          value={motivo}
                          onChange={(e) => setMotivo(e.target.value)}
                          placeholder="Motivo (p. ej. ya existe como CACU0001)"
                          className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-card px-2 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => void rechazar(s.id)}
                          disabled={!motivo.trim()}
                          className="rounded-md bg-destructive px-2 text-xs font-bold text-destructive-foreground disabled:opacity-60"
                        >
                          Confirmar
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
      {creando && (
        <DialogoCrearArticulo
          solicitud={creando}
          onCerrar={() => {
            setCreando(null);
            setVersion((v) => v + 1);
          }}
        />
      )}
    </>
  );
}
