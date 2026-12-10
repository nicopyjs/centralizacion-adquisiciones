"use client";

import { useCallback, useEffect, useState } from "react";

type OCPendiente = {
  numero: number;
  folio: string;
  area: string;
  creadaPor: string;
  ts: number;
  proveedor: string;
  centro: string;
  fecha: string;
  neto: number;
  iva: number;
  total: number;
  lineas: { codigo: string; descripcion: string; cantidad: number; precio: number }[];
};

const clp = (n: number) => `$${Math.round(n).toLocaleString("es-CL")}`;

export default function AprobacionOCPanel() {
  const [ocs, setOcs] = useState<OCPendiente[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  // Aprobación en dos pasos: primero «Aprobar», luego «Confirmar».
  const [confirmando, setConfirmando] = useState<number | null>(null);
  const [aprobando, setAprobando] = useState<number | null>(null);
  // Cada OC parte colapsada (solo el título); un clic la abre o la cierra.
  const [abiertas, setAbiertas] = useState<Set<number>>(new Set());
  const alternar = (numero: number) =>
    setAbiertas((prev) => {
      const sig = new Set(prev);
      if (sig.has(numero)) sig.delete(numero);
      else sig.add(numero);
      return sig;
    });

  async function aprobar(numero: number) {
    setAprobando(numero);
    setError(null);
    try {
      const r = await fetch("/api/oc-aprobacion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ numero }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "No se pudo aprobar.");
      setOcs((prev) => (prev ?? []).filter((o) => o.numero !== numero));
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo aprobar.");
    } finally {
      setAprobando(null);
      setConfirmando(null);
    }
  }

  const cargar = useCallback(async () => {
    setCargando(true);
    setError(null);
    try {
      const r = await fetch("/api/oc-aprobacion", { cache: "no-store" });
      const d = await r.json();
      if (!r.ok) throw new Error(r.status === 401 ? "Tu cuenta no tiene acceso a esta sección." : d.error);
      setOcs(d.ocs ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo leer la lista.");
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    cargar();
  }, [cargar]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-semibold text-card-foreground">
          {ocs ? `${ocs.length} OC por aprobar` : "Cargando…"}
        </p>
        <button
          type="button"
          onClick={cargar}
          disabled={cargando}
          className="inline-flex h-9 items-center rounded-lg border border-border bg-card px-3 text-sm font-semibold hover:bg-muted disabled:opacity-60"
        >
          {cargando ? "Actualizando…" : "Actualizar"}
        </button>
      </div>
      {error && (
        <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}
      {ocs && ocs.length === 0 && !error && (
        <p className="rounded-lg border border-border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
          No hay OC esperando aprobación. 🎉
        </p>
      )}
      {ocs?.map((oc) => (
        <article key={oc.numero} className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <button
            type="button"
            onClick={() => alternar(oc.numero)}
            aria-expanded={abiertas.has(oc.numero)}
            className="flex w-full flex-wrap items-start justify-between gap-3 text-left"
          >
            <div className="min-w-0">
              <h2 className="text-base font-extrabold text-primary">
                OC {oc.numero} · {oc.proveedor || "Proveedor"}
              </h2>
              <p className="text-xs text-muted-foreground">
                {oc.folio ? (<>Pedido <b>{oc.folio}</b> · </>) : null}
                {oc.area} · {oc.centro || "sin centro"} · emitida {oc.fecha}
                {oc.creadaPor ? ` · creada por ${oc.creadaPor}` : ""}
              </p>
            </div>
            <div className="flex items-start gap-3">
              <div className="text-right">
                <p className="text-lg font-extrabold tabular-nums text-primary">{clp(oc.total)}</p>
                <p className="text-[11px] text-muted-foreground">
                  Neto {clp(oc.neto)} · IVA {clp(oc.iva)}
                </p>
              </div>
              <span aria-hidden className="mt-1 text-muted-foreground">
                {abiertas.has(oc.numero) ? "▲" : "▼"}
              </span>
            </div>
          </button>
          {abiertas.has(oc.numero) && (
            <>
          <div className="mt-3 overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-sm">
              <thead className="bg-muted/60 text-left text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-3 py-1.5">Artículo</th>
                  <th className="w-20 px-3 py-1.5 text-right">Cant.</th>
                  <th className="w-28 px-3 py-1.5 text-right">Precio neto</th>
                  <th className="w-28 px-3 py-1.5 text-right">Subtotal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {oc.lineas.map((l, i) => (
                  <tr key={`${l.codigo}-${i}`}>
                    <td className="px-3 py-1.5">
                      {l.descripcion}
                      <span className="block text-[11px] text-muted-foreground">{l.codigo}</span>
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{l.cantidad}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{clp(l.precio)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{clp(l.cantidad * l.precio)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            <a
              href={`/api/oc-aprobacion/pdf?numero=${oc.numero}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-9 items-center rounded-lg border border-border bg-card px-3 text-sm font-semibold hover:bg-muted"
            >
              Ver PDF
            </a>
            {confirmando === oc.numero ? (
              <>
                <button
                  type="button"
                  disabled={aprobando !== null}
                  onClick={() => setConfirmando(null)}
                  className="inline-flex h-9 items-center rounded-lg px-3 text-sm font-semibold text-muted-foreground hover:bg-muted"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={aprobando !== null}
                  onClick={() => aprobar(oc.numero)}
                  className="inline-flex h-9 items-center rounded-lg bg-success px-4 text-sm font-bold text-white shadow-sm hover:opacity-90 disabled:opacity-60"
                >
                  {aprobando === oc.numero ? "Aprobando…" : `Confirmar: aprobar OC ${oc.numero} por ${clp(oc.total)}`}
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={aprobando !== null}
                onClick={() => setConfirmando(oc.numero)}
                className="inline-flex h-9 items-center rounded-lg bg-accent px-4 text-sm font-bold text-accent-foreground shadow-sm hover:bg-accent-hover"
              >
                Aprobar
              </button>
            )}
          </div>
            </>
          )}
        </article>
      ))}
    </div>
  );
}
