"use client";

/**
 * MAQUETA de «Gestión comercial proveedores». Por ahora solo la línea pactada de
 * ANWO ($150.000.000) es un dato acordado; las demás cifras son de ejemplo hasta
 * conectarlas a Defontana (OC sin consumir, facturas y cheques pendientes de pago).
 */

type FilaProveedor = {
  proveedor: string;
  lineaPactada: number;
  ocsSinConsumir: number;
  facturasPendientes: number;
  chequesPendientes: number;
  condicion: string;
};

const FILAS: FilaProveedor[] = [
  {
    proveedor: "ANWO",
    lineaPactada: 150_000_000,
    ocsSinConsumir: 38_400_000,
    facturasPendientes: 52_700_000,
    chequesPendientes: 21_300_000,
    condicion: "Crédito 30 días · cheque a 30/60/90",
  },
];

const clp = (n: number) => `${n < 0 ? "-" : ""}$${Math.abs(Math.round(n)).toLocaleString("es-CL")}`;

export default function GestionComercialProveedoresPanel() {
  return (
    <div className="space-y-3">
      <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
        <strong>Maqueta.</strong> Las cifras de OC sin consumir, facturas y cheques son de ejemplo; todavía no están
        conectadas a Defontana. La línea pactada de ANWO ($150.000.000) es un valor de prueba que puede cambiar.
      </p>

      <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-sm">
        <table className="w-full min-w-[1000px] border-collapse text-sm">
          <thead>
            <tr className="bg-primary text-left text-[11px] font-bold uppercase tracking-wide text-primary-foreground">
              <th className="px-4 py-3">Proveedor</th>
              <th className="px-4 py-3 text-right">Línea pactada</th>
              <th className="px-4 py-3 text-right">OCs sin consumir</th>
              <th className="px-4 py-3 text-right">Factura (pendiente de pago)</th>
              <th className="px-4 py-3 text-right">Cheque (pendiente de pago)</th>
              <th className="px-4 py-3 text-right">Línea disponible</th>
              <th className="px-4 py-3">Condición comercial</th>
              <th className="px-4 py-3">PDF</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {FILAS.map((f) => {
              const usada = f.ocsSinConsumir + f.facturasPendientes + f.chequesPendientes;
              const disponible = f.lineaPactada - usada;
              const pct = Math.min(100, Math.max(0, (usada / f.lineaPactada) * 100));
              const color = pct >= 90 ? "bg-red-600" : pct >= 70 ? "bg-amber-500" : "bg-emerald-600";
              const textoDisp = disponible < 0 ? "text-red-700" : pct >= 90 ? "text-red-700" : pct >= 70 ? "text-amber-700" : "text-emerald-700";
              return (
                <tr key={f.proveedor} className="align-top">
                  <td className="px-4 py-4 text-base font-extrabold text-primary">{f.proveedor}</td>
                  <td className="px-4 py-4 text-right font-semibold tabular-nums">{clp(f.lineaPactada)}</td>
                  <td className="px-4 py-4 text-right tabular-nums">{clp(f.ocsSinConsumir)}</td>
                  <td className="px-4 py-4 text-right tabular-nums">{clp(f.facturasPendientes)}</td>
                  <td className="px-4 py-4 text-right tabular-nums">{clp(f.chequesPendientes)}</td>
                  <td className="px-4 py-4 text-right">
                    <div className={`text-base font-extrabold tabular-nums ${textoDisp}`}>{clp(disponible)}</div>
                    <div className="mt-1.5 ml-auto h-2 w-36 overflow-hidden rounded-full bg-slate-200" title={`${pct.toFixed(0)}% de la línea usada`}>
                      <div className={`h-full ${color}`} style={{ width: `${pct}%` }} />
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted-foreground">{pct.toFixed(0)}% usada</div>
                  </td>
                  <td className="px-4 py-4 text-muted-foreground">{f.condicion}</td>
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
              );
            })}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-muted-foreground">
        Línea disponible = línea pactada − (OCs sin consumir + facturas pendientes de pago + cheques pendientes de pago).
      </p>
    </div>
  );
}
