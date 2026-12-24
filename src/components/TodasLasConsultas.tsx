"use client";

import { useState, useEffect } from "react";
import HistorialConsultas from "@/components/HistorialConsultas";
import type { EventoConsulta } from "@/lib/oc-consultas";

type OCConsultada = {
  numero: number;
  proveedor: string;
  estado: string;
  abiertas: number[];
  lineas: { linea: number; descripcion: string }[];
  eventos: EventoConsulta[];
};

/** Panel de admin: qué se consultó y cómo se aclaró en cada OC. A los demás no les aparece. */
export default function TodasLasConsultas() {
  const [ocs, setOcs] = useState<OCConsultada[] | null>(null);

  useEffect(() => {
    fetch("/api/oc-aprobacion/consulta", { cache: "no-store" })
      .then(async (r) => (r.ok ? setOcs((await r.json()).ocs ?? []) : null))
      .catch(() => {});
  }, []);

  if (!ocs) return null;

  return (
    <details className="mt-6 rounded-xl border border-border bg-card p-4 shadow-sm">
      <summary className="cursor-pointer text-sm font-extrabold text-primary">
        Historial de consultas de todas las OC ({ocs.length}) · solo admin
      </summary>
      {ocs.length === 0 && <p className="mt-3 text-sm text-muted-foreground">Todavía no hay consultas guardadas.</p>}
      <div className="mt-3 space-y-4">
        {ocs.map((oc) => (
          <section key={oc.numero} className="border-t border-border pt-3">
            <h3 className="text-sm font-bold text-primary">
              OC {oc.numero}
              {oc.proveedor && ` · ${oc.proveedor}`}
              <span className="ml-2 text-xs font-semibold text-muted-foreground">{oc.estado}</span>
              {oc.abiertas.length > 0 && (
                <span className="ml-2 rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-bold text-white">
                  {oc.abiertas.length} en consulta
                </span>
              )}
            </h3>
            {oc.eventos.some((e) => e.lineas.length === 0) && (
              <div className="mt-1.5 border-l-2 border-red-300 pl-2">
                <HistorialConsultas eventos={oc.eventos.filter((e) => e.lineas.length === 0)} />
              </div>
            )}
            {Array.from(new Set(oc.eventos.flatMap((e) => e.lineas)))
              .sort((a, b) => a - b)
              .map((linea) => (
                <div key={linea} className="mt-1.5 border-l-2 border-border pl-2">
                  <p className="text-xs font-semibold">
                    Línea {linea} · {oc.lineas.find((l) => l.linea === linea)?.descripcion ?? ""}
                  </p>
                  <HistorialConsultas eventos={oc.eventos.filter((e) => e.lineas.includes(linea))} />
                </div>
              ))}
          </section>
        ))}
      </div>
    </details>
  );
}
