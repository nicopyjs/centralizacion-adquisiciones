"use client";

import { type MonedaDeOC, textoMoneda } from "@/lib/monedas";
import { useCallback, useEffect, useState } from "react";
import HistorialConsultas from "@/components/HistorialConsultas";
import type { EventoConsulta } from "@/lib/oc-consultas";

type OCPendiente = {
  numero: number;
  folio: string;
  area: string;
  creadaPor: string;
  solicitante: string;
  presupuesto: string;
  ts: number;
  proveedor: string;
  centro: string;
  fecha: string;
  neto: number;
  moneda?: MonedaDeOC;
  iva: number;
  total: number;
  /** Líneas con una consulta abierta a Adquisiciones, por N° de línea. */
  consultas: Record<string, { por: string; ts: number; mensaje: string }>;
  lineas: { linea: number; codigo: string; descripcion: string; cantidad: number; precio: number }[];
  /** Consultas, respuestas y aclaraciones, de la más antigua a la más nueva. */
  historial: EventoConsulta[];
};

const clp = (n: number) => `$${Math.round(n).toLocaleString("es-CL")}`;

export default function AprobacionOCPanel() {
  const [ocs, setOcs] = useState<OCPendiente[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  // Hay cuentas que solo miran: sin botones de aprobar ni de consulta.
  const [puedeAprobar, setPuedeAprobar] = useState(false);
  const [puedeResponder, setPuedeResponder] = useState(false);
  // Texto de la respuesta o del motivo, por «OC-línea».
  const [respuestas, setRespuestas] = useState<Record<string, string>>({});
  const [aviso, setAviso] = useState<string | null>(null);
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

  async function responder(numero: number, linea: number, aclarar: boolean) {
    const clave = `${numero}-${linea}`;
    setEnviando(numero);
    setError(null);
    setAviso(null);
    try {
      const r = await fetch("/api/oc-aprobacion/consulta", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ numero, linea, texto: respuestas[clave], aclarar }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "No se pudo guardar.");
      setRespuestas((prev) => ({ ...prev, [clave]: "" }));
      if (d.avisado === false) setAviso("Quedó guardado, pero el correo de aviso no salió.");
      await cargar();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar.");
    } finally {
      setEnviando(null);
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

  // Anular también va en dos pasos: «Anular» y luego «Confirmar».
  const [anularConfirmando, setAnularConfirmando] = useState<number | null>(null);
  const [anulando, setAnulando] = useState<number | null>(null);
  const [motivosAnular, setMotivosAnular] = useState<Record<number, string>>({});

  async function anular(numero: number) {
    setAnulando(numero);
    setError(null);
    try {
      const r = await fetch("/api/oc-aprobacion/anular", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ numero, motivo: motivosAnular[numero] }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "No se pudo anular.");
      setOcs((prev) => (prev ?? []).filter((o) => o.numero !== numero));
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo anular.");
    } finally {
      setAnulando(null);
      setAnularConfirmando(null);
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
      setPuedeResponder(d.puedeResponder === true);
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
      {aviso && (
        <p role="status" className="rounded-lg border border-amber-400 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {aviso}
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
                {oc.presupuesto ? (<>Presupuesto <b>{oc.presupuesto}</b> · </>) : null}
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
                {oc.moneda && <p className="text-[11px] font-semibold text-amber-800">{textoMoneda(oc.moneda)}</p>}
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
                  const hilo = oc.historial.filter((e) => e.lineas.includes(l.linea));
                  const clave = `${oc.numero}-${l.linea}`;
                  const sinTexto = !(respuestas[clave] ?? "").trim();
                  return (
                  <tr key={`${l.codigo}-${i}`} className={consulta ? "bg-red-50" : undefined}>
                    <td className="px-3 py-1.5">
                      {l.descripcion}
                      <span className="block text-[11px] text-muted-foreground">{l.codigo}</span>
                      {hilo.length > 0 && (
                        <div className="mt-1.5 max-w-xl border-l-2 border-border pl-2">
                          <HistorialConsultas eventos={hilo} />
                          {consulta && puedeResponder && (
                            <div className="mt-1.5">
                              <textarea
                                value={respuestas[clave] ?? ""}
                                onChange={(e) => setRespuestas((p) => ({ ...p, [clave]: e.target.value }))}
                                maxLength={2000}
                                rows={2}
                                aria-label={`Respuesta sobre ${l.descripcion}`}
                                placeholder="Responde, o explica por qué queda aclarada"
                                className="w-full rounded-lg border border-border bg-card p-2 text-sm text-card-foreground"
                              />
                              <div className="mt-1 flex flex-wrap gap-2">
                                <button
                                  type="button"
                                  disabled={enviando !== null || sinTexto}
                                  onClick={() => responder(oc.numero, l.linea, false)}
                                  className="inline-flex h-8 items-center rounded-lg border border-border bg-card px-3 text-xs font-bold text-primary hover:bg-muted disabled:opacity-60"
                                >
                                  Responder
                                </button>
                                <button
                                  type="button"
                                  disabled={enviando !== null || sinTexto}
                                  onClick={() => responder(oc.numero, l.linea, true)}
                                  className="inline-flex h-8 items-center rounded-lg bg-success px-3 text-xs font-bold text-white hover:opacity-90 disabled:opacity-60"
                                >
                                  Marcar aclarado
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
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
          {puedeAprobar && anularConfirmando === oc.numero && (
            <div className="mt-3 rounded-lg border border-red-300 bg-red-50 p-3">
              <label className="block text-xs font-bold uppercase tracking-wide text-red-700">
                Motivo de la anulación (obligatorio)
                <textarea
                  value={motivosAnular[oc.numero] ?? ""}
                  onChange={(e) => setMotivosAnular((p) => ({ ...p, [oc.numero]: e.target.value }))}
                  maxLength={2000}
                  rows={3}
                  autoFocus
                  placeholder="¿Por qué se anula esta OC? Queda en el historial y se avisa al solicitante."
                  className="mt-1 w-full rounded-lg border border-border bg-card p-2 text-sm font-normal normal-case text-card-foreground"
                />
              </label>
            </div>
          )}
          <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
            {puedeAprobar && (
              <div className="mr-auto flex items-center gap-2">
                {anularConfirmando === oc.numero ? (
                  <>
                    <button
                      type="button"
                      disabled={anulando !== null}
                      onClick={() => setAnularConfirmando(null)}
                      className="inline-flex h-9 items-center rounded-lg px-3 text-sm font-semibold text-muted-foreground hover:bg-muted"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      disabled={anulando !== null || !(motivosAnular[oc.numero] ?? "").trim()}
                      onClick={() => anular(oc.numero)}
                      className="inline-flex h-9 items-center rounded-lg bg-red-600 px-4 text-sm font-bold text-white shadow-sm hover:bg-red-700 disabled:opacity-60"
                    >
                      {anulando === oc.numero ? "Anulando…" : `Confirmar: anular OC ${oc.numero}`}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={anulando !== null || aprobando !== null}
                    onClick={() => setAnularConfirmando(oc.numero)}
                    className="inline-flex h-9 items-center rounded-lg border border-red-600 bg-card px-4 text-sm font-bold text-red-600 hover:bg-red-600 hover:text-white disabled:opacity-60"
                  >
                    Anular
                  </button>
                )}
              </div>
            )}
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
