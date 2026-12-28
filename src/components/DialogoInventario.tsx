"use client";

import { useEffect, useRef, useState } from "react";

const clp = (n: number) => `$${Math.round(n).toLocaleString("es-CL")}`;
const labelClass = "mb-0.5 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground";

type Doc = {
  tipo: string;
  tipoNombre: string;
  folio: number;
  anio: number;
  fecha: string;
  estado: string;
  bodegaOrigen: string;
  bodegaDestino: string;
  centro: string;
  clasificador1: string;
  clasificador2: string;
  glosa: string;
  lineas: { codigo: string; descripcion: string; cantidad: number; precio: number }[];
  total: number;
};

/** Detalle de solo lectura de un documento de inventario (consumo interno, etc.). */
export default function DialogoInventario({ tipo, folio, onCerrar }: { tipo: string; folio: number; onCerrar: () => void }) {
  const [doc, setDoc] = useState<Doc | null>(null);
  const [error, setError] = useState<string | null>(null);
  const caja = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let vigente = true;
    fetch(`/api/pedidos/inventario-detalle?tipo=${encodeURIComponent(tipo)}&folio=${folio}`)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!vigente) return;
        if (!r.ok) setError(d.error || "No se pudo leer el documento.");
        else setDoc(d.documento as Doc);
      })
      .catch(() => vigente && setError("No se pudo conectar. Reintenta."));
    caja.current?.focus();
    return () => {
      vigente = false;
    };
  }, [tipo, folio]);

  const fechaCL = (f: string) => (f ? f.split("-").reverse().join("-") : "—");

  return (
    <div
      className="fixed inset-0 z-[60] grid place-items-center bg-primary/50 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCerrar();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onCerrar();
        }
      }}
    >
      <div
        ref={caja}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={`Documento de inventario ${tipo}-${folio}`}
        className="max-h-[85dvh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-card p-5 shadow-2xl outline-none"
      >
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-base font-extrabold uppercase tracking-wide text-primary">
            {doc?.tipoNombre || "Documento de inventario"}
            <span className="ml-2 text-xs font-semibold normal-case tracking-normal text-muted-foreground">
              {tipo}-{folio}
            </span>
          </h3>
          <button type="button" onClick={onCerrar} aria-label="Cerrar" className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted">
            ✕
          </button>
        </div>
        {error ? (
          <p role="alert" className="mt-4 text-sm font-semibold text-destructive">{error}</p>
        ) : !doc ? (
          <p className="mt-6 text-sm text-muted-foreground">Consultando Defontana…</p>
        ) : (
          <div className="mt-3 space-y-3 text-sm text-card-foreground">
            <dl className="grid grid-cols-3 gap-3">
              <div><dt className={labelClass}>Folio</dt><dd className="font-semibold tabular-nums">{doc.folio}</dd></div>
              <div><dt className={labelClass}>Fecha</dt><dd className="font-semibold tabular-nums">{fechaCL(doc.fecha)}</dd></div>
              <div><dt className={labelClass}>Bodega</dt><dd className="font-semibold">{doc.bodegaOrigen || doc.bodegaDestino || "—"}</dd></div>
              <div><dt className={labelClass}>Centro de negocio</dt><dd className="font-semibold">{doc.centro || "—"}</dd></div>
              <div><dt className={labelClass}>Clasificador 1</dt><dd className="font-semibold">{doc.clasificador1 || "—"}</dd></div>
              <div><dt className={labelClass}>Clasificador 2</dt><dd className="font-semibold">{doc.clasificador2 || "—"}</dd></div>
            </dl>
            {doc.glosa && (
              <div className="rounded-lg border border-border bg-muted/40 px-3 py-2">
                <p className={labelClass}>Glosa</p>
                <p className="break-words">{doc.glosa}</p>
              </div>
            )}
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-sm">
                <thead className="bg-muted/60 text-left text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">Artículo</th>
                    <th className="px-3 py-2 text-right">Cantidad</th>
                    <th className="px-3 py-2 text-right">Precio unit.</th>
                    <th className="px-3 py-2 text-right">Monto</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {doc.lineas.map((l, i) => (
                    <tr key={`${l.codigo}-${i}`}>
                      <td className="px-3 py-2">
                        {l.descripcion || l.codigo}
                        <span className="block text-[11px] text-muted-foreground">{l.codigo}</span>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{l.cantidad.toLocaleString("es-CL")}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{clp(l.precio)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{clp(l.cantidad * l.precio)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-muted/40 font-bold">
                    <td className="px-3 py-2" colSpan={3}>Total</td>
                    <td className="px-3 py-2 text-right tabular-nums">{clp(doc.total)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )}
        <div className="mt-4 flex justify-end">
          <button type="button" onClick={onCerrar} className="inline-flex h-10 items-center rounded-lg border border-border bg-card px-5 text-sm font-semibold hover:bg-muted">
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}
