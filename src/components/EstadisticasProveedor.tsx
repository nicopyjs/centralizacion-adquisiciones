"use client";

import { useEffect, useRef, useState } from "react";
import { generarPdfEstadisticas, type Fila } from "@/lib/estadisticas-pdf";

/** Sobre este porcentaje del total comprometido, las OC vivas piden revisión urgente. */
const LIMITE_OC_VIVAS = 20;

type Props = {
  nombre: string;
  rut: string;
  /** null = esa parte no se pudo calcular. */
  facturas: number | null;
  cheques: number | null;
  tarjeta: number | null;
  anticipos: number | null;
  ocVivas: number | null;
  /** null o 0 = sin línea pactada. */
  lineaPactada: number | null;
  /** Se llama con el monto nuevo una vez guardado, para que la tabla de atrás se actualice. */
  onLineaCambiada: (monto: number) => void;
  onCerrar: () => void;
};

const clp = (n: number) => `${n < 0 ? "-" : ""}$${Math.abs(Math.round(n)).toLocaleString("es-CL")}`;
const porciento = (v: number, total: number) => (total > 0 ? (v / total) * 100 : 0);

function Barra({ pct, color }: { pct: number; color: string }) {
  return (
    <div className="flex items-center justify-center gap-1.5 xl:gap-2">
      <div className="h-2.5 w-10 overflow-hidden xl:w-16 2xl:w-28 rounded-sm bg-slate-100">
        <div className={`h-full ${color}`} style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
      </div>
      <span className="w-10 text-right tabular-nums xl:w-12">{pct.toFixed(1)}%</span>
    </div>
  );
}

/** Las cifras van alineadas por la derecha entre sí, y el bloque centrado bajo «Importe». */
function Cifra({ children }: { children: React.ReactNode }) {
  return <span className="inline-block min-w-[6.5rem] text-right xl:min-w-[7.5rem]">{children}</span>;
}

export default function EstadisticasProveedor({ nombre, rut, facturas, cheques, tarjeta, anticipos, ocVivas, lineaPactada, onLineaCambiada, onCerrar }: Props) {
  const [compras, setCompras] = useState<{ porAnio: Record<string, number>; hasta: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [oc, setOc] = useState<{ estado: string; cantidad: number; total: number }[] | null>(null);
  const [errorOc, setErrorOc] = useState<string | null>(null);
  const caja = useRef<HTMLDivElement>(null);
  const [editando, setEditando] = useState(false);
  const [borrador, setBorrador] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [errorLinea, setErrorLinea] = useState<string | null>(null);
  const [generando, setGenerando] = useState(false);

  useEffect(() => {
    let vigente = true;
    fetch(`/api/proveedores/compras?rut=${encodeURIComponent(rut)}`, { cache: "no-store" })
      .then(async (res) => {
        const d = await res.json().catch(() => ({}));
        if (!vigente) return;
        if (!res.ok) setError(d.error || "No se pudieron leer las compras.");
        else setCompras(d);
      })
      .catch(() => vigente && setError("No se pudo conectar. Reintenta."));
    fetch(`/api/proveedores/oc-estados?rut=${encodeURIComponent(rut)}`, { cache: "no-store" })
      .then(async (res) => {
        const d = await res.json().catch(() => ({}));
        if (!vigente) return;
        if (!res.ok) setErrorOc(d.error || "No se pudieron leer las OC.");
        else setOc(d.estados);
      })
      .catch(() => vigente && setErrorOc("No se pudo conectar. Reintenta."));
    caja.current?.focus();
    return () => {
      vigente = false;
    };
  }, [rut]);

  const completo = facturas !== null && cheques !== null && tarjeta !== null && anticipos !== null && ocVivas !== null;
  // Los anticipos ya pagados restan de lo que se debe, igual que en la línea disponible.
  const subtotal = (facturas ?? 0) + (cheques ?? 0) + (tarjeta ?? 0) - (anticipos ?? 0);
  const total = subtotal + (ocVivas ?? 0);
  const urgente = porciento(ocVivas ?? 0, total) > LIMITE_OC_VIVAS;

  const fila = (concepto: string, valor: number | null, opciones: { fuerte?: boolean; observacion?: React.ReactNode } = {}) => (
    <tr className={opciones.fuerte ? "font-extrabold text-primary" : ""}>
      <td className="py-1 pr-2 xl:pr-4">{concepto}</td>
      <td className="whitespace-nowrap py-1 pr-2 xl:pr-4 text-center tabular-nums"><Cifra>{valor === null ? "sin dato" : clp(valor)}</Cifra></td>
      <td className="py-1 pr-2 xl:pr-4">{valor !== null && <Barra pct={porciento(valor, total)} color="bg-blue-500" />}</td>
      <td className="py-1">{opciones.observacion}</td>
    </tr>
  );

  // Año actual primero, luego los cuatro anteriores uno a uno y el resto junto.
  const anio = Number((compras?.hasta ?? "").slice(0, 4)) || new Date().getFullYear();
  const periodos = compras
    ? [
        { nombre: "Año actual", monto: compras.porAnio[anio] ?? 0 },
        ...[1, 2, 3, 4].map((i) => ({ nombre: String(anio - i), monto: compras.porAnio[anio - i] ?? 0 })),
        {
          nombre: "Anteriores",
          monto: Object.entries(compras.porAnio).reduce((a, [y, v]) => a + (Number(y) < anio - 4 ? v : 0), 0),
        },
      ]
    : [];
  const totalCompras = periodos.reduce((a, p) => a + p.monto, 0);

  // Capacidad de pago: lo facturado este año menos lo que aún se debe (más lo anticipado).
  const facturado = compras ? (compras.porAnio[anio] ?? 0) : null;
  const pagadas =
    facturado === null || facturas === null || cheques === null || tarjeta === null || anticipos === null
      ? null
      : facturado - facturas - cheques - tarjeta + anticipos;
  const capacidad: [string, number | null][] = [
    ["Pagadas", pagadas],
    ["Pendientes", facturas],
    ["Documentadas con cheques", cheques],
    ["Documentadas con TC", tarjeta],
    ["Anticipos", anticipos],
  ];
  const totalOc = (oc ?? []).reduce((a, e) => a + e.total, 0);

  const conLinea = lineaPactada !== null && lineaPactada > 0;
  const disponible = (lineaPactada ?? 0) - subtotal;

  function empezarEdicion() {
    setBorrador(conLinea ? String(lineaPactada) : "");
    setErrorLinea(null);
    setEditando(true);
  }

  async function guardarLinea() {
    const digitos = borrador.replace(/\D/g, "");
    if (!digitos) {
      setErrorLinea("Escribe el monto en pesos (0 si no tiene línea).");
      return;
    }
    const monto = Number(digitos);
    setGuardando(true);
    setErrorLinea(null);
    try {
      const res = await fetch("/api/proveedores/linea-pactada", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rut, monto }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "No se pudo guardar.");
      onLineaCambiada(d.lineaPactada ?? monto);
      setEditando(false);
    } catch (e) {
      setErrorLinea(e instanceof Error ? e.message : "No se pudo conectar. Reintenta.");
    } finally {
      setGuardando(false);
    }
  }

  async function descargarPdf() {
    setGenerando(true);
    try {
      const logo = await fetch("/neb-logo.jpg")
        .then((r) => (r.ok ? r.arrayBuffer() : undefined))
        .catch(() => undefined);
      const filasObl: Fila[] = [
        { concepto: "Facturas", valor: facturas },
        { concepto: "Cheques", valor: cheques },
        { concepto: "Tarjeta de crédito", valor: tarjeta },
        { concepto: "Anticipos", valor: anticipos === null ? null : anticipos === 0 ? 0 : -anticipos },
        { concepto: "Sub-total", valor: subtotal, fuerte: true },
        { concepto: "OC vivas sin facturar", valor: ocVivas },
      ];
      const bytes = await generarPdfEstadisticas(
        {
          nombre,
          rut,
          fecha: new Date().toLocaleDateString("es-CL").replace(/\//g, "-"),
          lineaPactada,
          usada: subtotal,
          obligacion: { filas: filasObl, total, ocVivasPct: ocVivas === null ? null : porciento(ocVivas, total), urgente, incompleto: !completo },
          compras: compras ? { filas: periodos.map((p) => ({ concepto: p.nombre, valor: p.monto })), total: totalCompras, hasta: compras.hasta } : null,
          capacidad: facturado === null ? null : { facturado, filas: capacidad.map(([concepto, valor]) => ({ concepto, valor })) },
          oc,
        },
        logo
      );
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `Estadisticas comerciales - ${nombre} - ${new Date().toISOString().slice(0, 10)}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      console.error("PDF de estadísticas:", e);
      alert("No se pudo generar el PDF. Reintenta.");
    } finally {
      setGenerando(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[60] grid place-items-center bg-primary/50 p-2 xl:p-4 backdrop-blur-[2px]"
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
        aria-label={`Estadísticas comerciales de ${nombre}`}
        className="max-h-[94dvh] w-full max-w-[1500px] overflow-y-auto rounded-2xl bg-card p-3 text-card-foreground xl:p-5 shadow-2xl outline-none"
      >
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-base font-extrabold uppercase tracking-wide text-primary">
            Estadísticas comerciales
            <span className="ml-2 text-sm font-semibold normal-case tracking-normal text-muted-foreground">
              <strong className="text-base font-extrabold text-foreground">{nombre}</strong> · {new Date().toLocaleDateString("es-CL")}
            </span>
          </h3>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-x-4 gap-y-1 text-sm">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Línea pactada</span>
              {editando ? (
                <>
                  <input
                    autoFocus
                    inputMode="numeric"
                    value={borrador}
                    onChange={(e) => {
                      const n = e.target.value.replace(/\D/g, "");
                      setBorrador(n ? Number(n).toLocaleString("es-CL") : "");
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void guardarLinea();
                      if (e.key === "Escape") {
                        e.stopPropagation();
                        setEditando(false);
                      }
                    }}
                    placeholder="150.000.000"
                    aria-label="Línea pactada en pesos"
                    className="w-36 rounded-lg border border-border bg-background px-2 py-1 text-right text-sm tabular-nums outline-none focus:border-primary"
                  />
                  <button
                    type="button"
                    onClick={() => void guardarLinea()}
                    disabled={guardando}
                    className="rounded-lg bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground disabled:opacity-60"
                  >
                    {guardando ? "Guardando…" : "Guardar"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditando(false)}
                    disabled={guardando}
                    className="rounded-lg border border-border px-2.5 py-1 text-xs font-semibold hover:bg-muted"
                  >
                    Cancelar
                  </button>
                </>
              ) : (
                <>
                  <strong className="text-base font-extrabold tabular-nums text-foreground">{conLinea ? clp(lineaPactada!) : "Sin línea"}</strong>
                  <button
                    type="button"
                    onClick={empezarEdicion}
                    className="rounded-lg border border-border px-2.5 py-1 text-xs font-semibold hover:bg-muted"
                  >
                    ✎ Editar
                  </button>
                </>
              )}
            </div>
            {conLinea && !editando && (
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Línea disponible</span>
                <strong className={`text-base font-extrabold tabular-nums ${disponible < 0 ? "text-red-700" : "text-emerald-700"}`}>{clp(disponible)}</strong>
              </div>
            )}
            <button
              type="button"
              onClick={() => void descargarPdf()}
              disabled={generando}
              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground hover:opacity-90 disabled:opacity-60"
            >
              {generando ? "Generando…" : "⬇ PDF"}
            </button>
          </div>
          <button
            type="button"
            onClick={onCerrar}
            aria-label="Cerrar"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted"
          >
            ✕
          </button>
        </div>

        {errorLinea && (
          <p role="alert" className="mt-2 text-right text-xs font-semibold text-destructive">
            {errorLinea}
          </p>
        )}

        <div className="mt-3 grid gap-3 xl:mt-4 xl:gap-4 lg:grid-cols-2">
          <section className="overflow-x-auto rounded-xl border border-border p-3 xl:p-4">
            <h4 className="mb-2 text-sm font-bold text-primary">Obligación comercial actual</h4>
            <table className="w-full whitespace-nowrap text-[13px] xl:text-sm">
              <thead className="text-left text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="py-1 pr-2 xl:pr-4">Concepto</th>
                  <th className="py-1 pr-2 xl:pr-4 text-center">Importe</th>
                  <th className="py-1 pr-2 xl:pr-4 text-center">%</th>
                  <th className="py-1">Observaciones</th>
                </tr>
              </thead>
              <tbody>
                {fila("Facturas", facturas)}
                {fila("Cheques", cheques)}
                {fila("Tarjeta de crédito", tarjeta)}
                {fila("Anticipos", anticipos === null ? null : anticipos === 0 ? 0 : -anticipos)}
                {fila("Sub-total", subtotal, { fuerte: true })}
                {fila("OC vivas sin facturar", ocVivas, {
                  observacion: completo && total > 0 && (
                    <span
                      className={`whitespace-nowrap rounded-full px-1.5 py-1 text-[10px] xl:px-2.5 xl:text-[11px] font-bold uppercase ${urgente ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-800"}`}
                    >
                      {urgente ? "Revisar urgente" : "Hacer seguimiento"}
                    </span>
                  ),
                })}
                <tr className="border-t-2 border-foreground/40 font-extrabold text-primary">
                  <td className="py-1 pr-2 xl:pr-4">Total comprometido</td>
                  <td className="whitespace-nowrap py-1 pr-2 xl:pr-4 text-center tabular-nums"><Cifra>{clp(total)}</Cifra></td>
                  <td colSpan={2} className="py-1 text-xs font-semibold text-amber-700">
                    {completo ? "" : "Incompleto: falta algún dato"}
                  </td>
                </tr>
              </tbody>
            </table>
          </section>

          <section className="rounded-xl border border-border p-3 xl:p-4">
            <h4 className="mb-2 text-sm font-bold text-primary">Evolución de compras (IVA incl.)</h4>
            {error ? (
              <p role="alert" className="text-sm font-semibold text-destructive">
                {error}
              </p>
            ) : !compras ? (
              <p className="text-sm text-muted-foreground">Leyendo la contabilidad…</p>
            ) : (
              <>
                <table className="w-full whitespace-nowrap text-[13px] xl:text-sm">
                  <thead className="text-left text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="py-1 pr-2 xl:pr-4">Período</th>
                      <th className="py-1 pr-2 xl:pr-4 text-center">Importe</th>
                      <th className="py-1 text-center">%</th>
                    </tr>
                  </thead>
                  <tbody>
                    {periodos.map((p) => (
                      <tr key={p.nombre}>
                        <td className="py-1 pr-2 xl:pr-4">{p.nombre}</td>
                        <td className="whitespace-nowrap py-1 pr-2 xl:pr-4 text-center tabular-nums"><Cifra>{clp(p.monto)}</Cifra></td>
                        <td className="py-1">
                          <Barra pct={porciento(p.monto, totalCompras)} color="bg-emerald-500" />
                        </td>
                      </tr>
                    ))}
                    <tr className="border-t-2 border-foreground/40 font-extrabold text-primary">
                      <td className="py-1 pr-2 xl:pr-4">Total</td>
                      <td className="whitespace-nowrap py-1 pr-2 xl:pr-4 text-center tabular-nums"><Cifra>{clp(totalCompras)}</Cifra></td>
                      <td />
                    </tr>
                  </tbody>
                </table>
                <p className="mt-2 text-[11px] text-muted-foreground">
                  Facturas menos notas de crédito, según la contabilidad hasta el {compras.hasta.split("-").reverse().join("-")}.
                </p>
              </>
            )}
          </section>

          <section className="overflow-x-auto rounded-xl border border-border p-3 xl:p-4">
            <h4 className="mb-2 text-sm font-bold text-primary">Evolución año actual: capacidad de pago</h4>
            {error ? (
              <p role="alert" className="text-sm font-semibold text-destructive">
                {error}
              </p>
            ) : facturado === null ? (
              <p className="text-sm text-muted-foreground">Leyendo la contabilidad…</p>
            ) : (
              <table className="w-full whitespace-nowrap text-[13px] xl:text-sm">
                <thead className="text-left text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="py-1 pr-2 xl:pr-4">Concepto</th>
                    <th className="py-1 pr-2 xl:pr-4 text-center">Importe</th>
                    <th className="py-1 text-center">%</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="font-extrabold text-primary">
                    <td className="py-1 pr-2 xl:pr-4">Compras facturadas</td>
                    <td className="whitespace-nowrap py-1 pr-2 xl:pr-4 text-center tabular-nums"><Cifra>{clp(facturado)}</Cifra></td>
                    <td />
                  </tr>
                  {capacidad.map(([concepto, valor]) => (
                    <tr key={concepto}>
                      <td className="py-1 pr-2 xl:pr-4">{concepto}</td>
                      <td className="whitespace-nowrap py-1 pr-2 xl:pr-4 text-center tabular-nums"><Cifra>{valor === null ? "sin dato" : clp(valor)}</Cifra></td>
                      <td className="py-1">{valor !== null && <Barra pct={porciento(valor, facturado)} color="bg-emerald-500" />}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section className="overflow-x-auto rounded-xl border border-border p-3 xl:p-4">
            <h4 className="mb-2 text-sm font-bold text-primary">Evolución año actual: gestión de OC</h4>
            {errorOc ? (
              <p role="alert" className="text-sm font-semibold text-destructive">
                {errorOc}
              </p>
            ) : !oc ? (
              <p className="text-sm text-muted-foreground">Consultando Defontana…</p>
            ) : (
              <table className="w-full whitespace-nowrap text-[13px] xl:text-sm">
                <thead className="text-left text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="py-1 pr-2 xl:pr-4">Estado</th>
                    <th className="py-1 pr-2 xl:pr-4 text-right">OC</th>
                    <th className="py-1 pr-2 xl:pr-4 text-center">Importe</th>
                    <th className="py-1 text-center">%</th>
                  </tr>
                </thead>
                <tbody>
                  {oc.map((e) => (
                    <tr key={e.estado}>
                      <td className="py-1 pr-2 xl:pr-4">{e.estado}</td>
                      <td className="py-1 pr-2 xl:pr-4 text-right tabular-nums">{e.cantidad}</td>
                      <td className="whitespace-nowrap py-1 pr-2 xl:pr-4 text-center tabular-nums"><Cifra>{clp(e.total)}</Cifra></td>
                      <td className="py-1">
                        <Barra pct={porciento(e.total, totalOc)} color="bg-red-400" />
                      </td>
                    </tr>
                  ))}
                  <tr className="border-t-2 border-foreground/40 font-extrabold text-primary">
                    <td className="py-1 pr-2 xl:pr-4">Total</td>
                    <td className="py-1 pr-2 xl:pr-4 text-right tabular-nums">{oc.reduce((a, e) => a + e.cantidad, 0)}</td>
                    <td className="whitespace-nowrap py-1 pr-2 xl:pr-4 text-center tabular-nums"><Cifra>{clp(totalOc)}</Cifra></td>
                    <td />
                  </tr>
                </tbody>
              </table>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
