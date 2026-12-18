"use client";

import { Fragment } from "react";

export type PagoCuotaUI = { tipo: string; numero: string; fecha: string; monto: number; reciente?: boolean };
export type CuotaUI = { vence: string; deuda: number; abonos: number; saldo: number; pagos: PagoCuotaUI[] };
export type DocConvenioUI = {
  tipo: string;
  numero: string;
  esNC: boolean;
  fecha: string;
  total: number;
  cuotas: CuotaUI[];
  saldo: number;
  nota?: string;
};
export type ResumenUI = { facturado: number; notasCredito: number; neto: number; pagado: number; porPagar: number; sinFacturar: number };

type Props = {
  oc: number;
  lineaPactada: number;
  docs: DocConvenioUI[];
  resumen: ResumenUI;
  /** Abre el comprobante contable en una ventana. */
  onComprobante: (titulo: string, consulta: string) => void;
};

const clp = (n: number) => `${n < 0 ? "-" : ""}$${Math.abs(Math.round(n)).toLocaleString("es-CL")}`;
const fecha = (iso: string) => (iso ? iso.split("-").reverse().join("-") : "—");
const DIA = 864e5;

function diasHasta(iso: string, hoy: string): number {
  return Math.round((new Date(`${iso}T00:00:00Z`).getTime() - new Date(`${hoy}T00:00:00Z`).getTime()) / DIA);
}

type Estado = { texto: string; clase: string };
/** Estado de una cuota (o de un documento entero) a partir de su saldo y vencimiento. */
function estadoDe(deuda: number, saldo: number, vence: string, hoy: string): Estado {
  if (saldo <= 0.5) return { texto: "Pagada", clase: "bg-emerald-100 text-emerald-800" };
  const parcial = deuda - saldo > 0.5;
  if (vence && vence < hoy) return { texto: parcial ? "Parcial · vencida" : "Vencida", clase: "bg-red-100 text-red-800" };
  const d = vence ? diasHasta(vence, hoy) : null;
  if (parcial) return { texto: "Pago parcial", clase: "bg-amber-100 text-amber-800" };
  if (d !== null && d <= 7) return { texto: d === 0 ? "Vence hoy" : `Vence en ${d} d`, clase: "bg-amber-100 text-amber-800" };
  return { texto: "Por pagar", clase: "bg-slate-100 text-slate-700" };
}

function Insignia({ e }: { e: Estado }) {
  return <span className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${e.clase}`}>{e.texto}</span>;
}

function Tarjeta({ titulo, valor, tono = "", sub }: { titulo: string; valor: string; tono?: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-border bg-white px-3 py-2">
      <div className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">{titulo}</div>
      <div className={`text-lg font-extrabold tabular-nums ${tono || "text-primary"}`}>{valor}</div>
      {sub && <div className="text-[10px] text-muted-foreground">{sub}</div>}
    </div>
  );
}

export default function DetalleConvenio({ oc, lineaPactada, docs, resumen, onComprobante }: Props) {
  const hoy = new Date().toLocaleDateString("en-CA", { timeZone: "America/Santiago" });
  const pctPagado = resumen.neto > 0 ? Math.min(100, Math.max(0, (resumen.pagado / resumen.neto) * 100)) : 0;

  const chip = (p: PagoCuotaUI) => {
    if (p.reciente || !p.numero) {
      return (
        <span key={`r${p.monto}`} className="inline-block rounded-md border border-dashed border-border px-1.5 py-0.5 text-[10px] text-muted-foreground" title="Pago registrado en Defontana que la planilla contable aún no trae">
          Pago reciente · {clp(p.monto)}
        </span>
      );
    }
    const anio = /^\d{4}-/.test(p.fecha) ? p.fecha.slice(0, 4) : String(new Date().getFullYear());
    return (
      <button
        key={`${p.tipo}-${p.numero}-${p.monto}`}
        type="button"
        onClick={() => onComprobante(`${p.tipo} ${p.numero}`, `tipo=${encodeURIComponent(p.tipo)}&numero=${p.numero}&anio=${anio}`)}
        title="Ver comprobante contable"
        className="inline-flex items-center gap-1 rounded-md bg-blue-50 px-1.5 py-0.5 text-[11px] font-semibold text-blue-700 hover:bg-blue-100"
      >
        {p.tipo} {p.numero}
        <span className="font-normal text-blue-600/80">· {fecha(p.fecha)}</span>
      </button>
    );
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Facturas de la OC {oc}</h3>
        <span className="text-[11px] text-muted-foreground">Todo lo facturado: lo pagado y lo que queda por pagar</span>
      </div>

      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <Tarjeta titulo="Monto de la OC" valor={clp(lineaPactada)} />
        <Tarjeta
          titulo="Facturado (neto)"
          valor={clp(resumen.neto)}
          sub={resumen.notasCredito > 0 ? `${clp(resumen.facturado)} − NC ${clp(resumen.notasCredito)}` : docs.filter((d) => !d.esNC).length > 1 ? `${docs.filter((d) => !d.esNC).length} facturas` : undefined}
        />
        <Tarjeta titulo="Pagado" valor={clp(resumen.pagado)} tono="text-emerald-700" sub={resumen.neto > 0 ? `${pctPagado.toFixed(0)}% de lo facturado` : undefined} />
        <Tarjeta titulo="Por pagar" valor={clp(resumen.porPagar)} tono={resumen.porPagar > 0.5 ? "text-amber-700" : "text-emerald-700"} />
        <Tarjeta titulo="Sin facturar" valor={clp(resumen.sinFacturar)} tono="text-muted-foreground" sub="de la OC" />
      </div>
      {resumen.neto > 0 && (
        <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200" title={`${pctPagado.toFixed(0)}% pagado`}>
          <div className="h-full bg-emerald-500" style={{ width: `${pctPagado}%` }} />
        </div>
      )}

      {docs.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border bg-white px-3 py-4 text-center text-sm text-muted-foreground">Esta OC aún no tiene facturas.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-white">
          <table className="w-full min-w-[900px] text-xs">
            <thead className="bg-muted/60 text-left text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Documento</th>
                <th className="px-2 py-2">Vence</th>
                <th className="px-2 py-2 text-right">Deuda</th>
                <th className="px-2 py-2 text-right">Pagado</th>
                <th className="px-2 py-2 text-right">Saldo</th>
                <th className="px-3 py-2">Estado</th>
                <th className="px-3 py-2">Comprobante de pago</th>
              </tr>
            </thead>
            <tbody>
              {docs.map((d) => {
                const deuda = d.cuotas.reduce((a, c) => a + c.deuda, 0);
                const pagado = d.cuotas.reduce((a, c) => a + c.abonos, 0);
                const varias = d.cuotas.length > 1;
                const proxima = d.cuotas.find((c) => c.saldo > 0.5)?.vence ?? "";
                if (d.esNC) {
                  const aplicada = Math.abs(d.total) - Math.abs(d.saldo);
                  return (
                    <tr key={`${d.tipo}-${d.numero}`} className="border-t border-border bg-violet-50/60">
                      <td className="px-3 py-2">
                        <span className="rounded bg-violet-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-violet-800">Nota de crédito</span>
                        <div className="mt-0.5 font-bold tabular-nums">
                          {d.tipo} {d.numero}
                        </div>
                        {d.fecha && <div className="text-[10px] text-muted-foreground">Emitida el {fecha(d.fecha)}</div>}
                      </td>
                      <td className="px-2 py-2 text-muted-foreground">—</td>
                      <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums text-violet-800">{clp(d.total)}</td>
                      <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums text-violet-800">{aplicada > 0.5 ? clp(-aplicada) : "—"}</td>
                      <td className="whitespace-nowrap px-2 py-2 text-right font-bold tabular-nums text-violet-800">{clp(d.saldo)}</td>
                      <td className="px-3 py-2">
                        <Insignia e={Math.abs(d.saldo) <= 0.5 ? { texto: "Aplicada", clase: "bg-emerald-100 text-emerald-800" } : { texto: "A favor", clase: "bg-violet-100 text-violet-800" }} />
                      </td>
                      <td className="px-3 py-2 text-[11px] text-muted-foreground">Resta de lo facturado</td>
                    </tr>
                  );
                }
                const estado = estadoDe(deuda, d.saldo, proxima, hoy);
                return (
                  <Fragment key={`${d.tipo}-${d.numero}`}>
                    <tr className="border-t-2 border-border bg-slate-50">
                      <td className="px-3 py-2">
                        <div className="font-extrabold tabular-nums text-primary">
                          {d.tipo} {d.numero}
                          {varias && <span className="ml-2 text-[10px] font-normal text-muted-foreground">{d.cuotas.length} cuotas</span>}
                        </div>
                        <div className="text-[10px] text-muted-foreground">
                          {d.fecha ? `Emitida el ${fecha(d.fecha)} · ` : ""}Total {clp(d.total)}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-2 py-2 tabular-nums">{varias ? (proxima ? `Próx. ${fecha(proxima)}` : "—") : fecha(d.cuotas[0]?.vence ?? "")}</td>
                      <td className="whitespace-nowrap px-2 py-2 text-right font-bold tabular-nums">{clp(deuda || d.total)}</td>
                      <td className="whitespace-nowrap px-2 py-2 text-right font-bold tabular-nums text-emerald-700">{pagado > 0.5 ? clp(pagado) : "—"}</td>
                      <td className="whitespace-nowrap px-2 py-2 text-right font-extrabold tabular-nums">{clp(d.saldo)}</td>
                      <td className="px-3 py-2">{d.cuotas.length > 0 ? <Insignia e={estado} /> : <span className="text-[10px] text-muted-foreground">{d.saldo > 0.5 ? "Por pagar" : "Sin detalle"}</span>}</td>
                      <td className="px-3 py-2">
                        {!varias && d.cuotas[0]?.pagos.length ? <div className="flex flex-wrap gap-1">{d.cuotas[0].pagos.map(chip)}</div> : d.nota ? <span className="text-[10px] text-amber-700">{d.nota}</span> : null}
                      </td>
                    </tr>
                    {varias &&
                      d.cuotas.map((c, i) => {
                        const e = estadoDe(c.deuda, c.saldo, c.vence, hoy);
                        return (
                          <tr key={c.vence} className="border-t border-border/60">
                            <td className="py-1.5 pl-8 pr-2 text-muted-foreground">
                              <span className="mr-1 text-border">└</span>Cuota {i + 1} de {d.cuotas.length}
                            </td>
                            <td className="whitespace-nowrap px-2 py-1.5 tabular-nums">{fecha(c.vence)}</td>
                            <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums">{clp(c.deuda)}</td>
                            <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums text-emerald-700">{c.abonos > 0.5 ? clp(c.abonos) : "—"}</td>
                            <td className={`whitespace-nowrap px-2 py-1.5 text-right font-semibold tabular-nums ${c.saldo <= 0.5 ? "text-muted-foreground" : ""}`}>{clp(c.saldo)}</td>
                            <td className="px-3 py-1.5">
                              <Insignia e={e} />
                            </td>
                            <td className="px-3 py-1.5">{c.pagos.length > 0 ? <div className="flex flex-wrap gap-1">{c.pagos.map(chip)}</div> : <span className="text-[10px] text-muted-foreground">—</span>}</td>
                          </tr>
                        );
                      })}
                  </Fragment>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-foreground/40 bg-muted/40 font-extrabold">
                <td className="px-3 py-2" colSpan={2}>
                  Total de la OC (neto de notas de crédito)
                </td>
                <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums">{clp(resumen.neto)}</td>
                <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums text-emerald-700">{clp(resumen.pagado)}</td>
                <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums">{clp(resumen.porPagar)}</td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      <p className="text-[11px] text-muted-foreground">
        Cada pago muestra su comprobante contable: haz clic para ver el detalle. Si en una OC hay varias facturas, los totales las suman; las notas de crédito se restan.
        Un cheque emitido cuenta como pago de la factura aunque aún no se cobre (ese monto queda en la columna Cheques).
      </p>
    </div>
  );
}
