"use client";

import { useEffect, useState } from "react";

type Anulada = { numero: number; proveedor: string; centro: string; total: number; por: string; ts: number; motivo: string };

const clp = (n: number) => `$${Math.round(n).toLocaleString("es-CL")}`;
const cuando = (ts: number) =>
  new Date(ts).toLocaleString("es-CL", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Historial de OC anuladas de las áreas de la cuenta, con quién, cuándo y el motivo. */
export default function OCAnuladas() {
  const [ocs, setOcs] = useState<Anulada[] | null>(null);

  useEffect(() => {
    fetch("/api/oc-aprobacion/anuladas", { cache: "no-store" })
      .then(async (r) => (r.ok ? setOcs((await r.json()).ocs ?? []) : null))
      .catch(() => {});
  }, []);

  if (!ocs) return null;

  return (
    <details className="mt-6 rounded-xl border border-border bg-card p-4 shadow-sm">
      <summary className="cursor-pointer text-sm font-extrabold text-primary">Historial de OC anuladas ({ocs.length})</summary>
      {ocs.length === 0 && <p className="mt-3 text-sm text-muted-foreground">Todavía no hay OC anuladas.</p>}
      <div className="mt-3 space-y-3">
        {ocs.map((oc) => (
          <section key={oc.numero} className="border-t border-border pt-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-sm font-bold text-primary">
                OC {oc.numero}
                {oc.proveedor && ` · ${oc.proveedor}`}
                <span className="ml-2 rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-bold text-white">Anulada</span>
              </h3>
              <span className="text-sm font-semibold tabular-nums">{clp(oc.total)}</span>
            </div>
            <p className="text-xs text-muted-foreground">
              {oc.centro || "sin centro"}
              {oc.ts > 0 && ` · anulada por ${oc.por.replace("@nebchile.cl", "")} · ${cuando(oc.ts)}`}
            </p>
            <p className="mt-1 whitespace-pre-wrap border-l-2 border-red-300 pl-2 text-sm text-card-foreground">
              {oc.motivo || <span className="text-muted-foreground">Sin motivo registrado (anulada antes de que se pidiera).</span>}
            </p>
          </section>
        ))}
      </div>
    </details>
  );
}
