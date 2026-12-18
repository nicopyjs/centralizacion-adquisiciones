"use client";

import { useEffect, useMemo, useRef, useState } from "react";

type OC = { numero: number; fecha: string; estado: string; centro: string; total: number; comentario: string };

type Props = {
  nombre: string;
  rut: string;
  /** OC que hoy son convenio especial. */
  seleccionInicial: number[];
  /** Se llama con la selección guardada. */
  onGuardado: (ocs: number[]) => void;
  onCerrar: () => void;
};

const clp = (n: number) => `$${Math.round(n).toLocaleString("es-CL")}`;
const fecha = (iso: string) => (iso ? iso.split("-").reverse().join("-") : "—");

export default function ConveniosEspecialesDialogo({ nombre, rut, seleccionInicial, onGuardado, onCerrar }: Props) {
  const anioActual = new Date().getFullYear();
  const anios = Array.from({ length: anioActual - 2020 }, (_, i) => anioActual - i);
  const [anio, setAnio] = useState<number | null>(null);
  const [ocs, setOcs] = useState<OC[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [elegidas, setElegidas] = useState<Set<number>>(new Set(seleccionInicial));
  const [filtro, setFiltro] = useState("");
  const [guardando, setGuardando] = useState(false);
  const caja = useRef<HTMLDivElement>(null);

  useEffect(() => {
    caja.current?.focus();
  }, []);

  // Las OC se buscan solo del año elegido (traer todos los años tarda mucho).
  useEffect(() => {
    if (anio === null) return;
    let vigente = true;
    fetch(`/api/proveedores/convenios/ocs?rut=${encodeURIComponent(rut)}&anio=${anio}`, { cache: "no-store" })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!vigente) return;
        if (!r.ok) setError(d.error || "No se pudieron leer las OC.");
        else setOcs(d.ocs);
      })
      .catch(() => vigente && setError("No se pudo conectar. Reintenta."));
    return () => {
      vigente = false;
    };
  }, [rut, anio]);

  function elegirAnio(a: number) {
    if (a === anio) return;
    setOcs(null);
    setError(null);
    setFiltro("");
    setAnio(a);
  }

  const visibles = useMemo(() => {
    const q = filtro.trim().toLowerCase();
    if (!ocs) return [];
    if (!q) return ocs;
    return ocs.filter((o) => `${o.numero} ${o.centro} ${o.estado} ${o.comentario}`.toLowerCase().includes(q));
  }, [ocs, filtro]);
  // Elegidas que no están en el año que se ve (de otro año): se conservan hasta que se quiten.
  const otrasElegidas = Array.from(elegidas)
    .filter((n) => !(ocs ?? []).some((o) => o.numero === n))
    .sort((a, b) => b - a);

  function alternar(n: number) {
    setElegidas((s) => {
      const c = new Set(s);
      if (c.has(n)) c.delete(n);
      else c.add(n);
      return c;
    });
  }

  async function guardar() {
    setGuardando(true);
    setError(null);
    const lista = Array.from(elegidas);
    try {
      const r = await fetch("/api/proveedores/convenios", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rut, ocs: lista }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "No se pudo guardar.");
      onGuardado(lista);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo conectar. Reintenta.");
      setGuardando(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[60] grid place-items-center bg-primary/50 p-3 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCerrar();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onCerrar();
      }}
    >
      <div
        ref={caja}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={`Convenios especiales de ${nombre}`}
        className="flex max-h-[90dvh] w-full max-w-4xl flex-col rounded-2xl bg-card p-5 text-card-foreground shadow-2xl outline-none"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-extrabold uppercase tracking-wide text-primary">Convenios especiales</h3>
            <p className="text-sm text-muted-foreground">
              <strong className="text-foreground">{nombre}</strong> · Elige las OC que se muestran como convenio aparte: la línea pactada es el monto de la OC.
            </p>
          </div>
          <button type="button" onClick={onCerrar} aria-label="Cerrar" className="h-8 w-8 shrink-0 rounded-lg text-muted-foreground hover:bg-muted">
            ✕
          </button>
        </div>

        <div className="mt-3">
          <div className="mb-1 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Año de las OC</div>
          <div className="flex flex-wrap gap-1.5">
            {anios.map((a) => (
              <button
                key={a}
                type="button"
                onClick={() => elegirAnio(a)}
                aria-pressed={anio === a}
                className={`rounded-lg border px-3 py-1.5 text-sm font-semibold tabular-nums ${
                  anio === a ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted"
                }`}
              >
                {a}
              </button>
            ))}
          </div>
          {otrasElegidas.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              Ya elegidas de otro año:
              {otrasElegidas.map((n) => (
                <span key={n} className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 font-semibold tabular-nums text-amber-900">
                  OC {n}
                  <button type="button" onClick={() => alternar(n)} aria-label={`Quitar la OC ${n}`} className="text-amber-700 hover:text-red-700">
                    ✕
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        <input
          type="search"
          value={filtro}
          onChange={(e) => setFiltro(e.target.value)}
          placeholder="Filtrar por N° de OC, centro, estado o comentario…"
          aria-label="Filtrar OC"
          disabled={anio === null}
          className="mt-3 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus:border-primary disabled:opacity-50"
        />

        <div className="mt-3 min-h-0 flex-1 overflow-auto rounded-xl border border-border">
          {anio === null ? (
            <p className="p-6 text-center text-sm text-muted-foreground">Elige el año de las OC para buscarlas.</p>
          ) : error && !ocs ? (
            <p role="alert" className="p-4 text-sm font-semibold text-destructive">
              {error}
            </p>
          ) : !ocs ? (
            <p className="p-4 text-sm text-muted-foreground">Consultando las OC de {anio} en Defontana…</p>
          ) : (
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-muted text-left text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="w-10 px-3 py-2" />
                  <th className="py-2 pr-4">OC</th>
                  <th className="pr-4">Fecha</th>
                  <th className="pr-4">Estado</th>
                  <th className="pr-4">Centro de Negocio</th>
                  <th className="pr-4">Comentario</th>
                  <th className="pr-3 text-right">Monto</th>
                </tr>
              </thead>
              <tbody>
                {visibles.map((o) => (
                  <tr
                    key={o.numero}
                    className={`cursor-pointer border-t border-border hover:bg-muted/50 ${elegidas.has(o.numero) ? "bg-amber-50" : ""}`}
                    onClick={() => alternar(o.numero)}
                  >
                    <td className="px-3 py-1.5">
                      <input type="checkbox" checked={elegidas.has(o.numero)} onChange={() => alternar(o.numero)} aria-label={`OC ${o.numero}`} />
                    </td>
                    <td className="pr-4 font-semibold tabular-nums">{o.numero}</td>
                    <td className="whitespace-nowrap pr-4 tabular-nums">{fecha(o.fecha)}</td>
                    <td className="whitespace-nowrap pr-4">{o.estado}</td>
                    <td className="pr-4">{o.centro || "—"}</td>
                    <td className="max-w-[16rem] truncate pr-4" title={o.comentario}>
                      {o.comentario || "—"}
                    </td>
                    <td className="whitespace-nowrap pr-3 text-right tabular-nums">{clp(o.total)}</td>
                  </tr>
                ))}
                {visibles.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-4 text-center text-muted-foreground">
                      {filtro.trim() ? "Sin OC que coincidan." : `Este proveedor no tiene OC emitidas en ${anio}.`}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>

        {error && ocs && (
          <p role="alert" className="mt-2 text-sm font-semibold text-destructive">
            {error}
          </p>
        )}
        <div className="mt-3 flex items-center justify-between gap-3">
          <span className="text-xs text-muted-foreground">{elegidas.size} OC elegida(s)</span>
          <div className="flex gap-2">
            <button type="button" onClick={onCerrar} disabled={guardando} className="rounded-lg border border-border px-4 py-2 text-sm font-semibold hover:bg-muted">
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => void guardar()}
              disabled={guardando}
              className="rounded-lg bg-primary px-4 py-2 text-sm font-bold text-primary-foreground disabled:opacity-60"
            >
              {guardando ? "Guardando…" : "Guardar"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
