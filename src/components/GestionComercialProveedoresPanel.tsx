"use client";

import { Fragment, useCallback, useEffect, useState } from "react";

type DocPendiente = {
  cuenta: string;
  tipo: string;
  numero: string;
  monto: number;
  vence: string;
  esCheque: boolean;
};
type OCSinConsumir = { numero: number; estado: string; total: number; facturado: number; pendiente: number };
type Proveedor = {
  id: string;
  nombre: string;
  rut: string;
  lineaPactada: number;
  ocsSinConsumir: number | null;
  facturasPendientes: number | null;
  chequesPendientes: number | null;
  ocs: OCSinConsumir[];
  documentos: DocPendiente[];
  condicionPago: string;
  avisos: string[];
  calculado: number;
};

const clp = (n: number) => `${n < 0 ? "-" : ""}$${Math.abs(Math.round(n)).toLocaleString("es-CL")}`;
const fecha = (iso: string) => (iso ? iso.split("-").reverse().join("-") : "—");

/** «CHEQUE306090» → «Cheque a 30/60/90 días». */
function condicionLegible(c: string): string {
  const m = /^([A-ZÁÉÍÓÚ ]+?)\s*(\d{2,})$/.exec(c.trim().toUpperCase());
  if (!m) return c || "—";
  const dias = m[2].match(/\d{2}/g) ?? [m[2]];
  const medio = m[1].trim().toLowerCase();
  return `${medio.charAt(0).toUpperCase()}${medio.slice(1)} a ${dias.join("/")} días`;
}

export default function GestionComercialProveedoresPanel() {
  const [datos, setDatos] = useState<Proveedor[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);
  const [abierto, setAbierto] = useState<string | null>(null);

  const cargar = useCallback(async (refrescar: boolean) => {
    setCargando(true);
    setError(null);
    try {
      const r = await fetch(`/api/proveedores/linea${refrescar ? "?refrescar=1" : ""}`, { cache: "no-store" });
      if (r.status === 401) {
        window.location.reload();
        return;
      }
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "No se pudo calcular la línea.");
      setDatos(d.proveedores);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error de red.");
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    // Carga inicial al abrir la pestaña.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void cargar(false);
  }, [cargar]);

  const calculado = datos?.length ? Math.min(...datos.map((p) => p.calculado)) : null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {calculado
            ? `Calculado a las ${new Date(calculado).toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit" })} desde Defontana (se guarda 15 min).`
            : "Calculando desde Defontana…"}
        </p>
        <button
          type="button"
          onClick={() => void cargar(true)}
          disabled={cargando}
          className="rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold hover:bg-muted disabled:opacity-60"
        >
          {cargando ? "Calculando…" : "↻ Recalcular"}
        </button>
      </div>

      {error && <p className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}

      <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-sm">
        <table className="w-full min-w-[1000px] border-collapse text-sm">
          <thead>
            <tr className="bg-primary text-left text-[11px] font-bold uppercase tracking-wide text-primary-foreground">
              <th className="px-4 py-3">Proveedor</th>
              <th className="px-4 py-3 text-right">Línea pactada</th>
              <th className="px-4 py-3 text-right">Factura (pendiente de pago)</th>
              <th className="px-4 py-3 text-right">Cheque (por pagar)</th>
              <th className="px-4 py-3 text-right">Línea disponible</th>
              <th className="px-4 py-3 text-right">OCs sin consumir</th>
              <th className="px-4 py-3">Condición comercial</th>
              <th className="px-4 py-3">PDF</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {!datos && cargando && (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-muted-foreground">
                  Calculando la línea con los datos de Defontana… puede tardar hasta un minuto.
                </td>
              </tr>
            )}
            {datos?.map((p) => {
              const partes = [p.facturasPendientes, p.chequesPendientes];
              const completo = partes.every((x) => x !== null);
              const usada = partes.reduce<number>((a, x) => a + (x ?? 0), 0);
              const disponible = p.lineaPactada - usada;
              const pct = Math.min(100, Math.max(0, (usada / p.lineaPactada) * 100));
              const color = pct >= 90 ? "bg-red-600" : pct >= 70 ? "bg-amber-500" : "bg-emerald-600";
              const textoDisp = pct >= 90 ? "text-red-700" : pct >= 70 ? "text-amber-700" : "text-emerald-700";
              const celda = (v: number | null) => (v === null ? <span className="text-muted-foreground">sin dato</span> : clp(v));
              const hoy = new Date().toISOString().slice(0, 10);
              return (
                <Fragment key={p.id}>
                  <tr className="align-top">
                    <td className="px-4 py-4">
                      <div className="text-base font-extrabold text-primary">{p.nombre}</div>
                      <div className="text-[11px] text-muted-foreground">{p.rut}</div>
                      <button
                        type="button"
                        onClick={() => setAbierto(abierto === p.id ? null : p.id)}
                        className="mt-1 text-[11px] font-semibold text-blue-700 hover:underline"
                      >
                        {abierto === p.id ? "Ocultar detalle" : "Ver detalle"}
                      </button>
                    </td>
                    <td className="px-4 py-4 text-right font-semibold tabular-nums">{clp(p.lineaPactada)}</td>
                    <td className="px-4 py-4 text-right tabular-nums">{celda(p.facturasPendientes)}</td>
                    <td className="px-4 py-4 text-right tabular-nums">{celda(p.chequesPendientes)}</td>
                    <td className="px-4 py-4 text-right">
                      <div className={`text-base font-extrabold tabular-nums ${textoDisp}`}>{clp(disponible)}</div>
                      <div className="mt-1.5 ml-auto h-2 w-36 overflow-hidden rounded-full bg-slate-200" title={`${pct.toFixed(0)}% de la línea usada`}>
                        <div className={`h-full ${color}`} style={{ width: `${pct}%` }} />
                      </div>
                      <div className="mt-0.5 text-[11px] text-muted-foreground">
                        {pct.toFixed(0)}% usada{completo ? "" : " · incompleto"}
                      </div>
                    </td>
                    <td className="px-4 py-4 text-right tabular-nums text-muted-foreground" title="Informativo: no se descuenta de la línea disponible">
                      {celda(p.ocsSinConsumir)}
                    </td>
                    <td className="px-4 py-4 text-muted-foreground">{condicionLegible(p.condicionPago)}</td>
                    <td className="px-4 py-4">
                      <button
                        type="button"
                        disabled
                        title="Próximamente: adjuntar el PDF del convenio con el proveedor"
                        className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-muted-foreground opacity-60"
                      >
                        Adjuntar PDF
                      </button>
                    </td>
                  </tr>
                  {p.avisos.length > 0 && (
                    <tr>
                      <td colSpan={8} className="bg-amber-50 px-4 py-2 text-xs text-amber-900">
                        {p.avisos.map((a) => (
                          <div key={a}>⚠ {a}</div>
                        ))}
                      </td>
                    </tr>
                  )}
                  {abierto === p.id && (
                    <tr>
                      <td colSpan={8} className="bg-muted/40 px-4 py-4">
                        <div className="grid gap-6 lg:grid-cols-2">
                          <div>
                            <h3 className="mb-1 text-xs font-bold uppercase tracking-wide text-muted-foreground">
                              OC vivas sin facturar ({p.ocs.length})
                            </h3>
                            <table className="w-full text-xs">
                              <thead className="text-left text-muted-foreground">
                                <tr>
                                  <th className="py-1">OC</th>
                                  <th>Estado</th>
                                  <th className="text-right">Total</th>
                                  <th className="text-right">Facturado</th>
                                  <th className="text-right">Sin facturar</th>
                                </tr>
                              </thead>
                              <tbody>
                                {p.ocs.map((o) => (
                                  <tr key={o.numero} className="border-t border-border">
                                    <td className="py-1 font-semibold tabular-nums">{o.numero}</td>
                                    <td>{o.estado}</td>
                                    <td className="text-right tabular-nums">{clp(o.total)}</td>
                                    <td className="text-right tabular-nums">{clp(o.facturado)}</td>
                                    <td className="text-right font-semibold tabular-nums">{clp(o.pendiente)}</td>
                                  </tr>
                                ))}
                                {p.ocs.length === 0 && (
                                  <tr>
                                    <td colSpan={5} className="py-2 text-muted-foreground">
                                      Sin OC pendientes de facturar.
                                    </td>
                                  </tr>
                                )}
                              </tbody>
                            </table>
                            <p className="mt-1 text-[11px] text-muted-foreground">
                              Cuenta las OC Aprobadas o Recepcionadas (parcial o completa) por lo que aún no tiene factura. Las
                              Ingresadas (sin aprobar) y las Cerradas no cuentan.
                            </p>
                          </div>
                          <div>
                            <h3 className="mb-1 text-xs font-bold uppercase tracking-wide text-muted-foreground">
                              Facturas y cheques pendientes de pago ({p.documentos.length})
                            </h3>
                            <table className="w-full text-xs">
                              <thead className="text-left text-muted-foreground">
                                <tr>
                                  <th className="py-1">Documento</th>
                                  <th>Tipo</th>
                                  <th>Vence</th>
                                  <th className="text-right">Saldo</th>
                                </tr>
                              </thead>
                              <tbody>
                                {p.documentos.map((d) => (
                                  <tr key={`${d.cuenta}-${d.tipo}-${d.numero}`} className="border-t border-border">
                                    <td className="py-1 font-semibold tabular-nums">
                                      {d.tipo} {d.numero}
                                    </td>
                                    <td>
                                      <span
                                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                          d.esCheque ? "bg-violet-100 text-violet-800" : "bg-sky-100 text-sky-800"
                                        }`}
                                      >
                                        {d.esCheque ? "Cheque" : "Factura"}
                                      </span>
                                    </td>
                                    <td className={d.vence && d.vence < hoy && d.monto > 0 ? "font-semibold text-red-700" : ""}>
                                      {fecha(d.vence)}
                                      {d.vence && d.vence < hoy && d.monto > 0 ? " · vencido" : ""}
                                    </td>
                                    <td className={`text-right tabular-nums ${d.monto < 0 ? "text-emerald-700" : ""}`}>
                                      {clp(d.monto)}
                                    </td>
                                  </tr>
                                ))}
                                {p.documentos.length === 0 && (
                                  <tr>
                                    <td colSpan={4} className="py-2 text-muted-foreground">
                                      Sin documentos pendientes.
                                    </td>
                                  </tr>
                                )}
                              </tbody>
                            </table>
                            <p className="mt-1 text-[11px] text-muted-foreground">
                              Saldo contable por documento en Defontana (cuenta de proveedores y «Cheques por pagar»). Un saldo
                              negativo es un monto a favor.
                            </p>
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-muted-foreground">
        Línea disponible = línea pactada − facturas pendientes de pago − cheques por pagar (cheques ya emitidos y aún no
        cobrados, como en el informe por análisis de la cuenta Cheques por pagar). Las OCs sin consumir se muestran como
        información y no se descuentan. Regla de los cheques: se cuentan los emitidos y no cobrados (restando los EGRESO de cobro); un cheque vencido hace más de 30 días se da por cobrado y no se cuenta. Esta regla es provisoria: hay que cotejarla con el informe por análisis de contabilidad. Las líneas pactadas son valores de prueba que pueden cambiar; el resto sale de
        Defontana.
      </p>
    </div>
  );
}
