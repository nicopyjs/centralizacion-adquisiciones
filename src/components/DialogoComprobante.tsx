"use client";

import { useEffect, useRef, useState } from "react";

const clp = (n: number) => `$${Math.round(n).toLocaleString("es-CL")}`;
const labelClass = "mb-0.5 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground";

type ComprobanteUI = {
  tipo: string;
  numero: string;
  fecha: string;
  comentario: string;
  centro: string;
  clasificador1: string;
  clasificador2: string;
  lineas: {
    linea: number;
    cuenta: string;
    nombre: string;
    debe: number;
    haber: number;
    glosa: string;
    rut: string;
    proveedor: string;
    tipoDoc: string;
    numeroDoc: string;
    vence: string;
  }[];
  totalDebe: number;
  totalHaber: number;
};

/** Comprobante contable de solo lectura (parte de entrada o factura), sobre el detalle de la OC. */
export default function DialogoComprobante({
  titulo,
  consulta,
  onCerrar,
}: {
  titulo: string;
  consulta: string;
  onCerrar: () => void;
}) {
  const [datos, setDatos] = useState<ComprobanteUI | null>(null);
  const [error, setError] = useState<string | null>(null);
  const caja = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let vigente = true;
    fetch(`/api/pedidos/comprobante?${consulta}`)
      .then(async (res) => {
        const d = await res.json().catch(() => ({}));
        if (!vigente) return;
        if (!res.ok) setError(d.error || "No se pudo leer el comprobante.");
        else setDatos(d.comprobante as ComprobanteUI);
      })
      .catch(() => vigente && setError("No se pudo conectar. Reintenta."));
    caja.current?.focus();
    return () => {
      vigente = false;
    };
  }, [consulta]);

  const fechaCL = (f: string) => (f ? f.split("-").reverse().join("-") : "—");
  const mismoTexto = (a: string, b: string) => a.replace(/\s+/g, " ") === b.replace(/\s+/g, " ");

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
        aria-label={`Comprobante contable de ${titulo}`}
        className="max-h-[85dvh] w-full max-w-6xl overflow-y-auto rounded-2xl bg-card p-5 shadow-2xl outline-none"
      >
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-base font-extrabold uppercase tracking-wide text-primary">
            Comprobante contable
            <span className="ml-2 text-xs font-semibold normal-case tracking-normal text-muted-foreground">
              {titulo}
            </span>
          </h3>
          <button
            type="button"
            onClick={onCerrar}
            aria-label="Cerrar"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"
          >
            ✕
          </button>
        </div>

        {error ? (
          <p role="alert" className="mt-4 text-sm font-semibold text-destructive">
            {error}
          </p>
        ) : !datos ? (
          <p className="mt-6 text-sm text-muted-foreground">Consultando Defontana…</p>
        ) : (
          <div className="mt-3 space-y-3 text-sm text-card-foreground">
            <dl className="grid grid-cols-3 gap-3">
              <div>
                <dt className={labelClass}>Comprobante</dt>
                <dd className="font-semibold">{datos.tipo}</dd>
              </div>
              <div>
                <dt className={labelClass}>Número</dt>
                <dd className="font-semibold tabular-nums">{datos.numero}</dd>
              </div>
              <div>
                <dt className={labelClass}>Fecha</dt>
                <dd className="font-semibold tabular-nums">{fechaCL(datos.fecha)}</dd>
              </div>
            </dl>
            <dl className="grid grid-cols-3 gap-3">
              <div>
                <dt className={labelClass}>Centro de negocio</dt>
                <dd className="font-semibold">{datos.centro || "—"}</dd>
              </div>
              <div>
                <dt className={labelClass}>Clasificador 1</dt>
                <dd className="font-semibold">{datos.clasificador1 || "—"}</dd>
              </div>
              <div>
                <dt className={labelClass}>Clasificador 2</dt>
                <dd className="font-semibold">{datos.clasificador2 || "—"}</dd>
              </div>
            </dl>
            {datos.comentario && (
              <div className="rounded-lg border border-border bg-muted/40 px-3 py-2">
                <p className={labelClass}>Comentario</p>
                <p className="break-words">{datos.comentario}</p>
              </div>
            )}
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-sm">
                <thead className="bg-muted/60 text-left text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="w-px px-3 py-2">Línea</th>
                    <th className="px-3 py-2">Cuenta</th>
                    <th className="w-px whitespace-nowrap px-3 py-2 text-right">Debe $</th>
                    <th className="w-px whitespace-nowrap px-3 py-2 text-right">Haber $</th>
                    <th className="w-[30%] border-l border-border px-3 py-2">Proveedor</th>
                    <th className="w-px px-3 py-2" title="Tipo de documento">Tipo</th>
                    <th className="w-px px-3 py-2">Número</th>
                    <th className="w-px px-3 py-2">Vencimiento</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {datos.lineas.map((l) => (
                    <tr key={l.linea}>
                      <td className="px-3 py-2 tabular-nums">{l.linea}</td>
                      <td className="px-3 py-2">
                        <span className="font-semibold">{l.nombre || l.cuenta}</span>
                        <span className="block text-[11px] text-muted-foreground">
                          {l.nombre ? l.cuenta : ""}
                          {l.glosa && !mismoTexto(l.glosa, datos.comentario) ? `${l.nombre ? " · " : ""}${l.glosa}` : ""}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{clp(l.debe)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{clp(l.haber)}</td>
                      <td className="border-l border-border px-3 py-2">
                        {l.proveedor || l.rut || "—"}
                        {l.proveedor && <span className="block text-[11px] text-muted-foreground">{l.rut}</span>}
                      </td>
                      <td className="px-3 py-2">{l.tipoDoc || "—"}</td>
                      <td className="px-3 py-2 tabular-nums">{l.numeroDoc || "—"}</td>
                      <td className="whitespace-nowrap px-3 py-2 tabular-nums">{fechaCL(l.vence)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-muted/40 font-bold">
                  <tr>
                    <td className="px-3 py-2" colSpan={2}>
                      Total
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{clp(datos.totalDebe)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{clp(datos.totalHaber)}</td>
                    <td className="border-l border-border" colSpan={4} />
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )}
        <div className="mt-4 flex justify-end">
          <button
            type="button"
            onClick={onCerrar}
            className="inline-flex h-9 items-center rounded-lg border border-border bg-card px-4 text-sm font-semibold text-primary shadow-sm hover:bg-muted"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}
