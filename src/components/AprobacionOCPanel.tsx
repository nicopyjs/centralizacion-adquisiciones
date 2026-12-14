"use client";

import { useCallback, useEffect, useState } from "react";

type OCPendiente = {
  numero: number;
  folio: string;
  area: string;
  creadaPor: string;
  solicitante: string;
  ts: number;
  proveedor: string;
  centro: string;
  fecha: string;
  neto: number;
  iva: number;
  total: number;
  /** Líneas con una consulta abierta a Adquisiciones, por N° de línea. */
  consultas: Record<string, { por: string; ts: number; mensaje: string }>;
  lineas: { linea: number; codigo: string; descripcion: string; cantidad: number; precio: number }[];
};

const clp = (n: number) => `$${Math.round(n).toLocaleString("es-CL")}`;

export default function AprobacionOCPanel() {
  const [ocs, setOcs] = useState<OCPendiente[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  // Hay cuentas que solo miran: sin botones de aprobar ni de consulta.
  const [puedeAprobar, setPuedeAprobar] = useState(false);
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

  // Artículos marcados para preguntar y el texto de la consulta, por OC.
  const [marcadas, setMarcadas] = useState<Record<number, number[]>>({});
  const [mensajes, setMensajes] = useState<Record<number, string>>({});
  const [enviando, setEnviando] = useState<number | null>(null);

  const marcar = (numero: number, linea: number) =>
    setMarcadas((prev) => {
      const actual = prev[numero] ?? [];
      return {
        ...prev,
        [numero]: actual.includes(linea) ? actual.filter((l) => l !== linea) : [...actual, linea],
      };
    });

  async function consultar(numero: number) {
    setEnviando(numero);
    setError(null);
    try {
      const r = await fetch("/api/oc-aprobacion/consulta", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ numero, lineas: marcadas[numero], mensaje: mensajes[numero] }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "No se pudo enviar la consulta.");
      setMarcadas((prev) => ({ ...prev, [numero]: [] }));
      setMensajes((prev) => ({ ...prev, [numero]: "" }));
      await cargar();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo enviar la consulta.");
    } finally {
      setEnviando(null);
    }
  }

  async function aclarar(numero: number, linea: number) {
    setError(null);
    try {
      const r = await fetch("/api/oc-aprobacion/consulta", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ numero, linea }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "No se pudo quitar la marca.");
      setOcs((prev) =>
        (prev ?? []).map((o) => {
          if (o.numero !== numero) return o;
          const consultas = { ...o.consultas };
          delete consultas[String(linea)];
          return { ...o, consultas };
        })
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo quitar la marca.");
    }
  }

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
      setPuedeAprobar(d.puedeAprobar === true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo leer la lista.");
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-semibold text-card-foreground">
          {ocs ? `${ocs.length} OC ${puedeAprobar ? "por aprobar" : "pendientes de aprobación · solo lectura"}` : "Cargando…"}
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
            className="flex w-full items-start justify-between gap-4 text-left"
          >
            <div className="min-w-0 flex-1">
              <h2 className="text-base font-extrabold text-primary">
                OC {oc.numero} · {oc.proveedor || "Proveedor"}
              </h2>
              <p className="text-xs text-muted-foreground">
                {oc.folio ? (<>Pedido <b>{oc.folio}</b> · </>) : null}
                {oc.solicitante ? (<>Solicitado por <b>{oc.solicitante}</b> · </>) : null}
                {oc.creadaPor ? (<>Gestor OC <b>{oc.creadaPor.replace("@nebchile.cl", "")}</b> · </>) : null}
                {oc.area} · {oc.centro || "sin centro"} · emitida {oc.fecha}
              </p>
            </div>
            <div className="flex shrink-0 items-start gap-3">
              <div className="text-right">
                {Object.keys(oc.consultas).length > 0 && (
                  <span className="mb-1 inline-block rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-bold text-white">
                    {Object.keys(oc.consultas).length} en consulta
                  </span>
                )}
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
                  {puedeAprobar && <th className="w-24 px-3 py-1.5 text-center">Consultar</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {oc.lineas.map((l, i) => {
                  const consulta = oc.consultas[String(l.linea)];
                  const marcada = (marcadas[oc.numero] ?? []).includes(l.linea);
                  return (
                  <tr key={`${l.codigo}-${i}`} className={consulta ? "bg-red-50" : undefined}>
                    <td className="px-3 py-1.5">
                      {l.descripcion}
                      <span className="block text-[11px] text-muted-foreground">{l.codigo}</span>
                      {consulta && (
                        <span className="mt-0.5 block text-[11px] font-semibold text-red-700">
                          En consulta: «{consulta.mensaje}» — {consulta.por},{" "}
                          {new Date(consulta.ts).toLocaleDateString("es-CL")}
                          {puedeAprobar && (
                            <button
                              type="button"
                              onClick={() => aclarar(oc.numero, l.linea)}
                              className="ml-2 underline hover:no-underline"
                            >
                              Marcar aclarado
                            </button>
                          )}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{l.cantidad}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{clp(l.precio)}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{clp(l.cantidad * l.precio)}</td>
                    {puedeAprobar && (
                    <td className="px-3 py-1.5 text-center">
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={marcada || !!consulta}
                        aria-label={`Consultar por ${l.descripcion}`}
                        disabled={!!consulta || enviando !== null}
                        onClick={() => marcar(oc.numero, l.linea)}
                        className={`inline-block h-5 w-5 rounded-full border-2 align-middle ${
                          marcada || consulta
                            ? "border-red-600 bg-red-600"
                            : "border-foreground/60 hover:border-red-600"
                        }`}
                      />
                    </td>
                    )}
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {(marcadas[oc.numero]?.length ?? 0) > 0 && (
            <div className="mt-3 rounded-lg border border-red-300 bg-red-50 p-3">
              <label className="block text-xs font-bold uppercase tracking-wide text-red-700">
                Consulta a Adquisiciones ({marcadas[oc.numero].length}{" "}
                {marcadas[oc.numero].length === 1 ? "artículo" : "artículos"})
                <textarea
                  value={mensajes[oc.numero] ?? ""}
                  onChange={(e) => setMensajes((p) => ({ ...p, [oc.numero]: e.target.value }))}
                  maxLength={2000}
                  rows={3}
                  placeholder="¿Qué necesitas aclarar?"
                  className="mt-1 w-full rounded-lg border border-border bg-card p-2 text-sm font-normal normal-case text-card-foreground"
                />
              </label>
              <div className="mt-2 flex justify-end">
                <button
                  type="button"
                  disabled={enviando !== null || !(mensajes[oc.numero] ?? "").trim()}
                  onClick={() => consultar(oc.numero)}
                  className="inline-flex h-9 items-center rounded-lg bg-red-600 px-4 text-sm font-bold text-white hover:bg-red-700 disabled:opacity-60"
                >
                  {enviando === oc.numero ? "Enviando…" : "Enviar correo a Adquisiciones"}
                </button>
              </div>
            </div>
          )}
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            <a
              href={`/api/oc-aprobacion/pdf?numero=${oc.numero}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-9 items-center rounded-lg border border-border bg-card px-3 text-sm font-semibold hover:bg-muted"
            >
              Ver PDF
            </a>
            {!puedeAprobar ? null : Object.keys(oc.consultas).length > 0 ? (
              <>
                <span className="self-center text-xs font-semibold text-red-700">
                  Resuelve las consultas para poder aprobar.
                </span>
                <button
                  type="button"
                  disabled
                  className="inline-flex h-9 cursor-not-allowed items-center rounded-lg bg-muted px-4 text-sm font-bold text-muted-foreground"
                >
                  🔒 Aprobar
                </button>
              </>
            ) : confirmando === oc.numero ? (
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
