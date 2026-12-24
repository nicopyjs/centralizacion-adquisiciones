"use client";

import ConveniosEspecialesDialogo from "@/components/ConveniosEspecialesDialogo";
import DetalleConvenio, { type DocConvenioUI, type ResumenUI } from "@/components/DetalleConvenio";
import DialogoComprobante from "@/components/DialogoComprobante";
import EstadisticasProveedor from "@/components/EstadisticasProveedor";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";

type DocPendiente = {
  cuenta: string;
  tipo: string;
  numero: string;
  monto: number;
  vence: string;
  esCheque: boolean;
  esTarjeta?: boolean;
  oc?: string;
  centro?: string;
  cuotas?: { vence: string; deuda: number; abonos: number; saldo: number }[];
};
type OCSinConsumir = { numero: number; fecha: string; centro: string; estado: string; total: number; facturado: number; pendiente: number };
type Proveedor = {
  id: string;
  nombre: string;
  rut: string;
  /** null si el proveedor no tiene línea pactada (se encontró en la búsqueda). */
  lineaPactada: number | null;
  ocsSinConsumir: number | null;
  facturasPendientes: number | null;
  chequesPendientes: number | null;
  tarjetaPendiente?: number | null;
  anticipos?: number | null;
  anticiposAplicados?: { tipo: string; numero: string; monto: number; comprobante: string; fecha: string; aplicadoEn: string; fechaAplicacion: string }[];
  anticiposDetalle?: { tipo: string; numero: string; monto: number; comprobante: string; fecha: string }[];
  ocs: OCSinConsumir[];
  documentos: DocPendiente[];
  condicionPago: string;
  avisos: string[];
  calculado: number;
  /** Solo en las filas de convenio especial (una OC): su línea pactada es el monto de la OC. */
  convenio?: { oc: number; estado: string; fecha: string; centro: string; docs: DocConvenioUI[]; resumen: ResumenUI };
};
type ConvenioCalculado = Omit<Proveedor, "id" | "nombre" | "calculado" | "convenio"> & {
  oc: number;
  estado: string;
  fecha: string;
  centro: string;
  lineaPactada: number;
  docs: DocConvenioUI[];
  resumen: ResumenUI;
};
type EstadoConvenios = { items: ConvenioCalculado[]; ocs: number[]; cargando: boolean; error?: string; calculado?: number };

const rutKey = (r: string) => r.replace(/[^0-9kK]/g, "").replace(/^0+/, "").toUpperCase();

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

/** Solo presentación: misma fórmula que usa la tabla (facturas + cheques + tarjeta − anticipos). */
const usadaDe = (p: Proveedor) =>
  [p.facturasPendientes, p.chequesPendientes, p.tarjetaPendiente === undefined ? 0 : p.tarjetaPendiente].reduce<number>((a, x) => a + (x ?? 0), 0) - (p.anticipos ?? 0);

type EstadoLinea = "critico" | "atencion" | "ok" | "sinlinea";
function estadoDe(p: Proveedor): EstadoLinea {
  if (p.lineaPactada === null || p.lineaPactada <= 0) return "sinlinea";
  const pct = (usadaDe(p) / p.lineaPactada) * 100;
  return pct >= 90 ? "critico" : pct >= 70 ? "atencion" : "ok";
}

const ESTILO_ESTADO: Record<EstadoLinea, { etiqueta: string; pill: string; punto: string }> = {
  critico: { etiqueta: "Crítica", pill: "bg-red-100 text-red-800", punto: "bg-red-600" },
  atencion: { etiqueta: "Atención", pill: "bg-amber-100 text-amber-800", punto: "bg-amber-500" },
  ok: { etiqueta: "Holgada", pill: "bg-emerald-100 text-emerald-800", punto: "bg-emerald-600" },
  sinlinea: { etiqueta: "Sin línea", pill: "bg-slate-100 text-slate-600", punto: "bg-slate-400" },
};

export default function GestionComercialProveedoresPanel() {
  const [filtro, setFiltro] = useState<EstadoLinea | "todos">("todos");
  const [datos, setDatos] = useState<Proveedor[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);
  const [actualizando, setActualizando] = useState(false);
  const [texto, setTexto] = useState("");
  const [sugerencias, setSugerencias] = useState<{ rut: string; nombre: string; giro: string }[]>([]);
  const [buscando, setBuscando] = useState(false);
  const [elegido, setElegido] = useState<Proveedor | null>(null);
  const [calculandoElegido, setCalculandoElegido] = useState<string | null>(null);
  const [errorBusqueda, setErrorBusqueda] = useState<string | null>(null);
  const [verComprobante, setVerComprobante] = useState<{ titulo: string; consulta: string } | null>(null);
  const [verAplicados, setVerAplicados] = useState(false);
  const [estadisticas, setEstadisticas] = useState<Proveedor | null>(null);
  const [convenios, setConvenios] = useState<Record<string, EstadoConvenios>>({});
  const [selector, setSelector] = useState<Proveedor | null>(null);
  const [verConvenios, setVerConvenios] = useState<Proveedor | null>(null);
  const conveniosPedidos = useRef(new Set<string>());
  const [abierto, setAbierto] = useState<{ id: string; col: "factura" | "cheque" | "tarjeta" | "oc" | "anticipo" } | null>(null);

  const cargar = useCallback(async (refrescar: boolean, silencioso = false): Promise<boolean> => {
    if (!silencioso) setCargando(true);
    if (!silencioso) setError(null);
    try {
      const r = await fetch(`/api/proveedores/linea${refrescar ? "?refrescar=1" : ""}`, { cache: "no-store" });
      if (r.status === 401) {
        // Sin recargar (así se creaba un bucle): se avisa y se deja volver a entrar.
        if (!silencioso) setError("Tu sesión no tiene acceso a esta página. Cierra sesión y entra de nuevo como Adquisiciones.");
        return false;
      }
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "No se pudo calcular la línea.");
      setDatos(d.proveedores);
      return d.actualizando === true;
    } catch (e) {
      if (!silencioso) setError(e instanceof Error ? e.message : "Error de red.");
      return false;
    } finally {
      if (!silencioso) setCargando(false);
    }
  }, []);

  const cargarConvenios = useCallback(async (rut: string, refrescar = false) => {
    const k = rutKey(rut);
    setConvenios((c) => ({ ...c, [k]: { items: c[k]?.items ?? [], ocs: c[k]?.ocs ?? [], cargando: true } }));
    try {
      const r = await fetch(`/api/proveedores/convenios?rut=${encodeURIComponent(rut)}${refrescar ? "&refrescar=1" : ""}`, { cache: "no-store" });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "No se pudieron calcular los convenios.");
      setConvenios((c) => ({ ...c, [k]: { items: d.convenios, ocs: d.ocs ?? [], cargando: false, calculado: d.calculado } }));
    } catch (e) {
      setConvenios((c) => ({
        ...c,
        [k]: { items: c[k]?.items ?? [], ocs: c[k]?.ocs ?? [], cargando: false, error: e instanceof Error ? e.message : "Error de red." },
      }));
    }
  }, []);

  /** Saca una OC de los convenios especiales del proveedor (se puede volver a agregar con «+ Elegir OC»). */
  const quitarConvenio = useCallback(
    async (rut: string, oc: number) => {
      const k = rutKey(rut);
      const restantes = (convenios[k]?.ocs ?? []).filter((n) => n !== oc);
      setConvenios((c) => ({
        ...c,
        [k]: { ...(c[k] ?? { cargando: false }), items: (c[k]?.items ?? []).filter((x) => x.oc !== oc), ocs: restantes, cargando: false, error: undefined },
      }));
      setAbierto(null);
      try {
        const r = await fetch("/api/proveedores/convenios", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ rut, ocs: restantes }),
        });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "No se pudo quitar la OC.");
      } catch (e) {
        // Sin guardar: se vuelve a leer lo que quedó en el servidor.
        void cargarConvenios(rut, true);
        setConvenios((c) => ({ ...c, [k]: { ...c[k], error: e instanceof Error ? e.message : "No se pudo quitar la OC." } }));
      }
    },
    [convenios, cargarConvenios]
  );

  useEffect(() => {
    // Carga inicial al abrir la pestaña: muestra el último cálculo y, si se está
    // actualizando por detrás, vuelve a mirar cada 8 s (hasta ~2 min).
    let vivo = true;
    (async () => {
      let sigue = await cargar(false);
      for (let i = 0; i < 15 && sigue && vivo; i++) {
        setActualizando(true);
        await new Promise((r) => setTimeout(r, 8000));
        if (!vivo) return;
        sigue = await cargar(false, true);
      }
      if (vivo) setActualizando(false);
    })();
    return () => {
      vivo = false;
    };
  }, [cargar]);

  // Sugerencias mientras se escribe (con una pequeña espera para no consultar en cada tecla).
  useEffect(() => {
    const q = texto.trim();
    if (q.length < 2) return;
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      setBuscando(true);
      try {
        const r = await fetch(`/api/proveedores/buscar?q=${encodeURIComponent(q)}`, { signal: ctl.signal, cache: "no-store" });
        if (r.status === 401) return;
        const d = await r.json();
        setSugerencias(r.ok ? d.proveedores : []);
      } catch {
        // cancelada o sin red
      } finally {
        if (!ctl.signal.aborted) setBuscando(false);
      }
    }, 250);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [texto]);

  async function elegir(s: { rut: string; nombre: string }) {
    setSugerencias([]);
    setTexto(s.nombre);
    setErrorBusqueda(null);
    setAbierto(null);
    setCalculandoElegido(s.nombre);
    try {
      const r = await fetch(`/api/proveedores/linea?rut=${encodeURIComponent(s.rut)}`, { cache: "no-store" });
      if (r.status === 401) throw new Error("Tu sesión no tiene acceso. Cierra sesión y entra de nuevo.");
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "No se pudo calcular este proveedor.");
      setElegido(d.proveedores[0]);
    } catch (e) {
      setErrorBusqueda(e instanceof Error ? e.message : "Error de red.");
    } finally {
      setCalculandoElegido(null);
    }
  }

  function limpiarBusqueda() {
    setTexto("");
    setSugerencias([]);
    setElegido(null);
    setErrorBusqueda(null);
    setAbierto(null);
  }

  /** «TRASPASO 241» → enlace que abre el comprobante (el año sale de la fecha del movimiento). */
  function enlaceComprobante(texto: string, fecha: string) {
    const m = /^(.+?)\s+(\d+)$/.exec(texto.trim());
    if (!m || !/^\d{4}-/.test(fecha)) return texto || "—";
    return (
      <button
        type="button"
        title="Ver comprobante contable"
        onClick={() =>
          setVerComprobante({ titulo: texto, consulta: `tipo=${encodeURIComponent(m[1])}&numero=${m[2]}&anio=${fecha.slice(0, 4)}` })
        }
        className="rounded px-1 font-semibold text-blue-700 underline decoration-dotted underline-offset-4 hover:bg-blue-50"
      >
        {texto}
      </button>
    );
  }

  // Siempre de mayor a menor línea pactada.
  const lista = elegido ? [elegido] : datos ? [...datos].sort((a, b) => (b.lineaPactada ?? 0) - (a.lineaPactada ?? 0)) : datos;
  const calculado = datos?.length ? Math.min(...datos.map((p) => p.calculado)) : null;

  // Solo para mostrar: resumen y filtro de la vista.
  const totales = (() => {
    const cuenta: Record<EstadoLinea, number> = { critico: 0, atencion: 0, ok: 0, sinlinea: 0 };
    let pactada = 0;
    let usada = 0;
    let conLinea = 0;
    for (const p of lista ?? []) {
      const e = estadoDe(p);
      cuenta[e]++;
      if (e !== "sinlinea") {
        conLinea++;
        pactada += p.lineaPactada ?? 0;
        usada += usadaDe(p);
      }
    }
    return { cuenta, pactada, usada, conLinea, disponible: pactada - usada, pctUsada: pactada > 0 ? Math.min(100, Math.max(0, (usada / pactada) * 100)) : 0 };
  })();
  const listaVista = lista && filtro !== "todos" && !elegido ? lista.filter((p) => estadoDe(p) === filtro) : lista;

  // Convenios especiales de cada proveedor a la vista: se piden una vez.
  const rutsVisibles = (lista ?? []).map((p) => p.rut).join("|");
  useEffect(() => {
    for (const rut of rutsVisibles.split("|").filter(Boolean)) {
      const k = rutKey(rut);
      if (conveniosPedidos.current.has(k)) continue;
      conveniosPedidos.current.add(k);
      void cargarConvenios(rut);
    }
  }, [rutsVisibles, cargarConvenios]);

  /** Los convenios especiales de un proveedor, con la forma de una fila de la tabla (mismas columnas). */
  const filasDeConvenios = (p: Proveedor): Proveedor[] =>
    (convenios[rutKey(p.rut)]?.items ?? []).map(
      (c): Proveedor => ({
        ...c,
        id: `${p.id}-oc${c.oc}`,
        nombre: `OC ${c.oc}`,
        calculado: convenios[rutKey(p.rut)]?.calculado ?? p.calculado,
        convenio: { oc: c.oc, estado: c.estado, fecha: c.fecha, centro: c.centro, docs: c.docs ?? [], resumen: c.resumen },
      })
    );

  const renderTabla = (rows: Proveedor[], enModal: boolean) => (
      <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-sm">
        <table className="w-full min-w-[1200px] border-collapse text-sm">
          <thead>
            <tr className="bg-primary text-left text-[11px] font-bold uppercase tracking-wide text-primary-foreground [&>th:nth-child(7)]:bg-white/10">
              <th className="px-4 py-3">{enModal ? "Convenio" : "Proveedor"}</th>
              <th className="px-4 py-3 text-center">Línea pactada</th>
              <th className="px-4 py-3 text-center">Facturas</th>
              <th className="px-4 py-3 text-center">Cheques</th>
              <th className="px-4 py-3 text-center">Tarjeta de crédito</th>
              <th className="px-4 py-3 text-center">Anticipos</th>
              <th className="px-4 py-3 text-center">Línea disponible</th>
              <th className="px-4 py-3 text-center">OCs sin consumir</th>
              <th className="px-4 py-3 text-center">Condición comercial</th>
              <th className="px-4 py-3 text-center">PDF</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {!rows.length && cargando && (
              <tr>
                <td colSpan={10} className="px-4 py-8 text-center text-muted-foreground">
                  Calculando la línea con los datos de Defontana… puede tardar hasta un minuto.
                </td>
              </tr>
            )}
            {!rows.length && !cargando && (
              <tr>
                <td colSpan={10} className="px-4 py-10 text-center text-muted-foreground">
                  {filtro !== "todos" && !enModal ? "Ningún proveedor en este estado. Quita el filtro para ver todos." : "Sin proveedores para mostrar."}
                </td>
              </tr>
            )}
            {rows.map((p) => {
              const partes = [p.facturasPendientes, p.chequesPendientes, p.tarjetaPendiente === undefined ? 0 : p.tarjetaPendiente];
              const completo = partes.every((x) => x !== null);
              const anticipos = p.anticipos ?? 0;
              const usada = partes.reduce<number>((a, x) => a + (x ?? 0), 0) - anticipos;
              const conLinea = p.lineaPactada !== null && p.lineaPactada > 0;
              const disponible = (p.lineaPactada ?? 0) - usada;
              const pct = conLinea ? Math.min(100, Math.max(0, (usada / p.lineaPactada!) * 100)) : 0;
              const color = pct >= 90 ? "bg-red-600" : pct >= 70 ? "bg-amber-500" : "bg-emerald-600";
              const textoDisp = pct >= 90 ? "text-red-700" : pct >= 70 ? "text-amber-700" : "text-emerald-700";
              const hoy = new Date().toISOString().slice(0, 10);
              const cifra = (v: number | null, col: "factura" | "cheque" | "tarjeta" | "oc" | "anticipo", extra = "") => {
                if (v === null) return <span className="text-muted-foreground">sin dato</span>;
                const activo = abierto?.id === p.id && abierto.col === col;
                return (
                  <button
                    type="button"
                    onClick={() => setAbierto(activo ? null : { id: p.id, col })}
                    title="Clic para ver el detalle"
                    className={`whitespace-nowrap rounded px-1.5 py-0.5 tabular-nums underline decoration-dotted underline-offset-4 hover:bg-blue-50 hover:text-blue-800 ${activo ? "bg-blue-100 font-bold text-blue-900" : extra}`}
                  >
                    {clp(v)} <span className="text-[9px]">{activo ? "▲" : "▼"}</span>
                  </button>
                );
              };
              return (
                <Fragment key={p.id}>
                  <tr className={`align-middle transition-colors ${p.convenio ? "bg-amber-50/60" : "hover:bg-muted/40"}`}>
                    <td className="px-4 py-4">
                      {p.convenio ? (
                        <div className="border-l-2 border-amber-400 pl-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-bold uppercase tracking-wide text-amber-700">Convenio especial</span>
                            <button
                              type="button"
                              onClick={() => void quitarConvenio(p.rut, p.convenio!.oc)}
                              title={`Quitar la OC ${p.convenio.oc} de los convenios especiales`}
                              aria-label={`Quitar la OC ${p.convenio.oc} de los convenios especiales`}
                              className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-1.5 py-1 text-[10px] font-bold uppercase tracking-wide text-red-700 shadow-sm transition hover:border-red-300 hover:bg-red-100 hover:text-red-800"
                            >
                              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <path d="M3 6h18" />
                                <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
                                <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                                <path d="M10 11v6M14 11v6" />
                              </svg>
                              Quitar
                            </button>
                          </div>
                          <div className="text-base font-extrabold text-primary">{p.nombre}</div>
                          <div className="text-[11px] text-muted-foreground">
                            {p.convenio.estado}
                            {p.convenio.fecha ? ` · ${fecha(p.convenio.fecha)}` : ""}
                            {p.convenio.centro ? ` · ${p.convenio.centro}` : ""}
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="text-base font-extrabold text-primary">{p.nombre}</div>
                          <div className="text-[11px] text-muted-foreground">{p.rut}</div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setSelector(p)}
                              className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-0.5 text-[11px] font-semibold text-primary hover:bg-blue-50"
                            >
                              <span aria-hidden="true">+</span> Convenios Especiales
                            </button>
                            {(convenios[rutKey(p.rut)]?.ocs.length ?? 0) > 0 && (
                              <button
                                type="button"
                                onClick={() => setVerConvenios(p)}
                                title="Abrir y analizar los convenios especiales"
                                className="inline-flex items-center gap-1 rounded-md bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground hover:opacity-90"
                              >
                                Ver convenios
                                <span className="rounded-full bg-white/25 px-1.5 text-[10px]">{convenios[rutKey(p.rut)]!.ocs.length}</span>
                              </button>
                            )}
                            {convenios[rutKey(p.rut)]?.cargando && <span className="text-[10px] text-muted-foreground">calculando…</span>}
                          </div>
                          {convenios[rutKey(p.rut)]?.error && (
                            <div className="mt-1 max-w-[16rem] text-[11px] text-red-700">{convenios[rutKey(p.rut)]!.error}</div>
                          )}
                        </>
                      )}
                    </td>
                    <td className="px-4 py-4 text-center font-semibold tabular-nums">{conLinea ? clp(p.lineaPactada!) : <span className="font-normal text-muted-foreground">Sin línea</span>}</td>
                    <td className="px-4 py-4 text-center tabular-nums">{cifra(p.facturasPendientes, "factura")}</td>
                    <td className="px-4 py-4 text-center tabular-nums">{cifra(p.chequesPendientes, "cheque")}</td>
                    <td className="px-4 py-4 text-center tabular-nums" title="Compras pagadas con tarjeta de crédito, cuotas aún no pagadas (cuenta 2.1.1010.30.20 Tarjeta Visa Empresa)">
                      {cifra(p.tarjetaPendiente === undefined ? 0 : p.tarjetaPendiente, "tarjeta")}
                    </td>
                    <td className="px-4 py-4 text-center tabular-nums" title="Anticipo a proveedores (cuenta 1.1.1040.50.02): suma a la línea disponible">
                      {cifra(p.anticipos ?? null, "anticipo")}
                    </td>
                    <td className="px-4 py-4 text-center">
                      {conLinea ? (
                        <>
                          <div className={`text-lg font-extrabold tabular-nums ${textoDisp}`}>{clp(disponible)}</div>
                          <div className="mx-auto mt-1.5 h-2 w-36 overflow-hidden rounded-full bg-slate-200" title={`${pct.toFixed(0)}% de la línea usada`}>
                            <div className={`h-full ${color}`} style={{ width: `${pct}%` }} />
                          </div>
                          <div className="mt-1 flex items-center justify-center gap-1.5 text-[11px] text-muted-foreground">
                            <span className={`rounded-full px-1.5 py-px text-[10px] font-bold uppercase ${ESTILO_ESTADO[estadoDe(p)].pill}`}>{ESTILO_ESTADO[estadoDe(p)].etiqueta}</span>
                            {pct.toFixed(0)}% usada{completo ? "" : " · incompleto"}
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="text-xs font-semibold text-muted-foreground">Deuda neta:</div>
                          <div className="text-base font-extrabold tabular-nums text-primary">{clp(usada)}</div>
                          <div className="mt-0.5 text-[11px] text-muted-foreground">Sin línea pactada</div>
                        </>
                      )}
                    </td>
                    <td className="px-4 py-4 text-center text-muted-foreground" title="Informativo: no se descuenta de la línea disponible">
                      <span className="inline-flex items-center gap-2">
                        {cifra(p.ocsSinConsumir, "oc", "text-muted-foreground")}
                        {!p.convenio && (
                        <button
                          type="button"
                          onClick={() => setEstadisticas(p)}
                          title="Estadísticas comerciales"
                          aria-label={`Estadísticas comerciales de ${p.nombre}`}
                          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-primary hover:bg-blue-50"
                        >
                          <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" aria-hidden="true">
                            <path d="M11 2.05A10 10 0 1 0 21.95 13H11V2.05Z" />
                            <path d="M13 2.05V11h8.95A10 10 0 0 0 13 2.05Z" />
                          </svg>
                        </button>
                        )}
                      </span>
                    </td>
                    <td className="px-4 py-4 text-center text-muted-foreground">{condicionLegible(p.condicionPago)}</td>
                    <td className="px-4 py-4 text-center align-middle">
                      <button
                        type="button"
                        disabled
                        title="Próximamente: adjuntar el PDF del convenio con el proveedor"
                        className="cursor-not-allowed rounded-lg border border-dashed border-border px-3 py-1.5 text-xs font-semibold text-muted-foreground opacity-50"
                      >
                        Adjuntar PDF
                      </button>
                    </td>
                  </tr>
                  {p.avisos.length > 0 && (
                    <tr>
                      <td colSpan={10} className="bg-amber-50 px-4 py-2 text-xs text-amber-900">
                        {p.avisos.map((a) => (
                          <div key={a}>⚠ {a}</div>
                        ))}
                      </td>
                    </tr>
                  )}
                  {abierto?.id === p.id && (
                    <tr>
                      <td colSpan={10} className="bg-muted/40 px-4 py-3">
                        <div className={p.convenio && abierto.col === "factura" ? "" : "max-w-5xl"}>
                          {p.convenio && abierto.col === "factura" ? (
                            <DetalleConvenio
                              oc={p.convenio.oc}
                              lineaPactada={p.lineaPactada ?? 0}
                              docs={p.convenio.docs}
                              resumen={p.convenio.resumen}
                              onComprobante={(titulo, consulta) => setVerComprobante({ titulo, consulta })}
                            />
                          ) : abierto.col === "oc" ? (
                            <>
                              <h3 className="mb-1 text-xs font-bold uppercase tracking-wide text-muted-foreground">
                                OC vivas sin facturar ({p.ocs.length})
                              </h3>
                              <table className="w-full text-xs">
                                <thead className="text-left text-muted-foreground">
                                  <tr>
                                    <th className="py-1 pr-6">OC</th>
                                    <th className="pr-8">Fecha OC</th>
                                    <th className="px-6 text-center">Centro de Negocio</th>
                                    <th className="pl-6 pr-6">Estado</th>
                                    <th className="pl-6 text-right">Total</th>
                                    <th className="pl-6 text-right">Facturado</th>
                                    <th className="pl-6 text-right">Sin facturar</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {p.ocs.map((o) => (
                                    <tr key={o.numero} className="border-t border-border">
                                      <td className="py-1 pr-6 font-semibold tabular-nums">{o.numero}</td>
                                      <td className="whitespace-nowrap pr-8 tabular-nums">{fecha(o.fecha)}</td>
                                      <td className="px-6">{o.centro || "—"}</td>
                                      <td className="whitespace-nowrap pl-6 pr-6">{o.estado}</td>
                                      <td className="whitespace-nowrap pl-6 text-right tabular-nums">{clp(o.total)}</td>
                                      <td className="whitespace-nowrap pl-6 text-right tabular-nums">{clp(o.facturado)}</td>
                                      <td className="whitespace-nowrap pl-6 text-right font-semibold tabular-nums">{clp(o.pendiente)}</td>
                                    </tr>
                                  ))}
                                  {p.ocs.length === 0 && (
                                    <tr>
                                      <td colSpan={7} className="py-2 text-muted-foreground">
                                        Sin OC pendientes de facturar.
                                      </td>
                                    </tr>
                                  )}
                                </tbody>
                                {p.ocs.length > 0 && (
                                  <tfoot>
                                    <tr className="border-t-2 border-foreground/40 font-extrabold">
                                      <td className="py-1.5" colSpan={4}>
                                        Total
                                      </td>
                                      <td className="whitespace-nowrap pl-6 text-right tabular-nums">{clp(p.ocs.reduce((a, o) => a + o.total, 0))}</td>
                                      <td className="whitespace-nowrap pl-6 text-right tabular-nums">{clp(p.ocs.reduce((a, o) => a + o.facturado, 0))}</td>
                                      <td className="whitespace-nowrap pl-6 text-right tabular-nums">{clp(p.ocs.reduce((a, o) => a + o.pendiente, 0))}</td>
                                    </tr>
                                  </tfoot>
                                )}
                              </table>
                              <p className="mt-1 text-[11px] text-muted-foreground">
                                Cuenta las OC Aprobadas o Recepcionadas (parcial o completa) por lo que aún no tiene factura. Las
                                Ingresadas (sin aprobar) y las Cerradas no cuentan.
                              </p>
                            </>
                          ) : abierto.col === "anticipo" ? (
                            (() => {
                              const docs = p.anticiposDetalle ?? [];
                              const total = docs.reduce((a, d) => a + d.monto, 0);
                              return (
                                <>
                                  <h3 className="mb-1 text-xs font-bold uppercase tracking-wide text-muted-foreground">
                                    Anticipos a proveedor sin aplicar ({docs.length})
                                  </h3>
                                  <table className="w-full text-xs">
                                    <thead className="text-left text-muted-foreground">
                                      <tr>
                                        <th className="py-1 pr-6">Anticipo a documento</th>
                                        <th className="pr-6">Comprobante de pago</th>
                                        <th className="pr-6">Fecha</th>
                                        <th className="text-right">Saldo</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {docs.map((d) => (
                                        <tr key={`${d.tipo}-${d.numero}`} className="border-t border-border">
                                          <td className="py-1 pr-6 font-semibold tabular-nums">
                                            {d.tipo} {d.numero}
                                          </td>
                                          <td className="pr-6">
                                            {enlaceComprobante(d.comprobante, d.fecha)}
                                          </td>
                                          <td className="whitespace-nowrap pr-6 tabular-nums">{fecha(d.fecha)}</td>
                                          <td className="text-right tabular-nums">{clp(d.monto)}</td>
                                        </tr>
                                      ))}
                                      {docs.length === 0 && (
                                        <tr>
                                          <td colSpan={4} className="py-2 text-muted-foreground">
                                            Sin anticipos pendientes de aplicar.
                                          </td>
                                        </tr>
                                      )}
                                    </tbody>
                                    {docs.length > 0 && (
                                      <tfoot>
                                        <tr className="border-t-2 border-foreground/40 font-extrabold">
                                          <td className="py-1.5" colSpan={3}>
                                            Total
                                          </td>
                                          <td className="text-right tabular-nums">{clp(total)}</td>
                                        </tr>
                                      </tfoot>
                                    )}
                                  </table>
                                  <p className="mt-1 text-[11px] text-muted-foreground">
                                    Saldo de la cuenta 1.1.1040.50.02 (Anticipo a proveedores) por documento, del año en curso.
                                    Suma a la línea disponible.
                                  </p>
                                  {(p.anticiposAplicados?.length ?? 0) > 0 && (
                                    <div className="mt-3">
                                      <button
                                        type="button"
                                        onClick={() => setVerAplicados((v) => !v)}
                                        className="text-xs font-semibold text-primary hover:underline"
                                      >
                                        {verAplicados ? "▲ Ocultar" : "▼ Ver"} anticipos ya aplicados ({p.anticiposAplicados!.length})
                                      </button>
                                      {verAplicados && (
                                        <table className="mt-1 w-full text-xs">
                                          <thead className="text-left text-muted-foreground">
                                            <tr>
                                              <th className="py-1 pr-6">Anticipo a documento</th>
                                              <th className="pr-6">Comprobante de pago</th>
                                              <th className="pr-6">Comprobante que lo aplicó</th>
                                              <th className="pr-6">Fecha aplicación</th>
                                              <th className="text-right">Monto aplicado</th>
                                            </tr>
                                          </thead>
                                          <tbody>
                                            {p.anticiposAplicados!.map((d) => (
                                              <tr key={`${d.tipo}-${d.numero}`} className="border-t border-border">
                                                <td className="py-1 pr-6 font-semibold tabular-nums">
                                                  {d.tipo} {d.numero}
                                                </td>
                                                <td className="pr-6">{enlaceComprobante(d.comprobante, d.fecha)}</td>
                                                <td className="pr-6">{enlaceComprobante(d.aplicadoEn, d.fechaAplicacion)}</td>
                                                <td className="whitespace-nowrap pr-6 tabular-nums">{fecha(d.fechaAplicacion)}</td>
                                                <td className="text-right tabular-nums">{clp(d.monto)}</td>
                                              </tr>
                                            ))}
                                          </tbody>
                                        </table>
                                      )}
                                      <p className="mt-1 text-[11px] text-muted-foreground">
                                        Anticipos del año que ya quedaron en saldo 0 (pagados y aplicados). Informativo: no suman a la línea.
                                      </p>
                                    </div>
                                  )}
                                </>
                              );
                            })()
                          ) : (
                            (() => {
                              const esTar = abierto.col === "tarjeta";
                              const esCh = abierto.col === "cheque" || esTar;
                              const docs = p.documentos.filter((d) => (esTar ? !!d.esTarjeta : abierto.col === "cheque" ? d.esCheque : !d.esCheque && !d.esTarjeta));
                              const total = docs.reduce((a, d) => a + d.monto, 0);
                              return (
                                <>
                                  <h3 className="mb-1 text-xs font-bold uppercase tracking-wide text-muted-foreground">
                                    {esTar ? "Cuotas de tarjeta de crédito por pagar" : esCh ? "Cheques por pagar" : "Facturas pendientes de pago"} ({docs.length})
                                  </h3>
                                  <table className="w-full text-xs">
                                    <thead className="text-left text-muted-foreground">
                                      <tr>
                                        <th className="py-1">Documento</th>
                                        {!esCh && <th className="pr-6">OC asociada</th>}
                                        {!esCh && <th className="px-4 text-center">Centro de Negocio</th>}
                                        <th className="pr-6">Vence</th>
                                        {!esCh && <th className="pl-4 text-right">Deuda</th>}
                                        {!esCh && <th className="pl-4 text-right">Abonos</th>}
                                        <th className="pl-4 text-right">Saldo</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {docs.map((d) => {
                                        const cuotas = !esCh ? (d.cuotas ?? []) : [];
                                        const deuda = cuotas.length ? cuotas.reduce((a, c) => a + c.deuda, 0) : d.monto;
                                        const abonos = cuotas.reduce((a, c) => a + c.abonos, 0);
                                        return (
                                          <Fragment key={`${d.cuenta}-${d.tipo}-${d.numero}`}>
                                            <tr className="border-t border-border">
                                              <td className="py-1 font-semibold tabular-nums">
                                                {d.tipo} {d.numero}
                                                {cuotas.length > 1 && <span className="ml-2 text-[10px] font-normal text-muted-foreground">{cuotas.length} cuotas</span>}
                                              </td>
                                              {!esCh && <td className="pr-6 tabular-nums">{d.oc ?? "—"}</td>}
                                              {!esCh && <td className="px-4">{d.centro ?? "—"}</td>}
                                              <td className={`whitespace-nowrap pr-6 ${d.vence && d.vence < hoy && d.monto > 0 ? "font-semibold text-red-700" : ""}`}>
                                                {fecha(d.vence)}
                                                {d.vence && d.vence < hoy && d.monto > 0 ? " · vencido" : ""}
                                              </td>
                                              {!esCh && <td className="whitespace-nowrap pl-4 text-right tabular-nums">{clp(deuda)}</td>}
                                              {!esCh && <td className="whitespace-nowrap pl-4 text-right tabular-nums text-emerald-700">{abonos > 0 ? clp(abonos) : "—"}</td>}
                                              <td className={`whitespace-nowrap pl-4 text-right tabular-nums ${d.monto < 0 ? "text-emerald-700" : ""}`}>{clp(d.monto)}</td>
                                            </tr>
                                            {cuotas.length > 1 &&
                                              cuotas.map((c, i) => {
                                                const pagada = c.saldo <= 0.5;
                                                const vencida = !pagada && c.vence !== "" && c.vence < hoy;
                                                return (
                                                  <tr key={c.vence} className="bg-white/60 text-[11px] text-muted-foreground">
                                                    <td colSpan={3} className="py-0.5 pl-5">
                                                      ↳ Cuota {i + 1} de {cuotas.length}
                                                      {pagada && <span className="ml-2 rounded bg-emerald-100 px-1.5 py-px text-[10px] font-bold uppercase text-emerald-800">Pagada</span>}
                                                    </td>
                                                    <td className={`whitespace-nowrap pr-6 ${vencida ? "font-semibold text-red-700" : ""}`}>
                                                      {fecha(c.vence)}
                                                      {vencida ? " · vencida" : ""}
                                                    </td>
                                                    <td className="whitespace-nowrap pl-4 text-right tabular-nums">{clp(c.deuda)}</td>
                                                    <td className="whitespace-nowrap pl-4 text-right tabular-nums text-emerald-700">{c.abonos > 0 ? clp(c.abonos) : "—"}</td>
                                                    <td className={`whitespace-nowrap pl-4 text-right font-semibold tabular-nums ${pagada ? "" : "text-foreground"}`}>{clp(c.saldo)}</td>
                                                  </tr>
                                                );
                                              })}
                                          </Fragment>
                                        );
                                      })}
                                      {docs.length === 0 && (
                                        <tr>
                                          <td colSpan={esCh ? 3 : 7} className="py-2 text-muted-foreground">
                                            Sin documentos pendientes.
                                          </td>
                                        </tr>
                                      )}
                                    </tbody>
                                    {docs.length > 0 && (
                                      <tfoot>
                                        <tr className="border-t-2 border-foreground/40 font-extrabold">
                                          <td className="py-1.5" colSpan={esCh ? 2 : 4}>
                                            Total
                                          </td>
                                          {!esCh && (
                                            <td className="pl-4 text-right tabular-nums">
                                              {clp(docs.reduce((a, d) => a + (d.cuotas?.length ? d.cuotas.reduce((x, c) => x + c.deuda, 0) : d.monto), 0))}
                                            </td>
                                          )}
                                          {!esCh && (
                                            <td className="pl-4 text-right tabular-nums">{clp(docs.reduce((a, d) => a + (d.cuotas ?? []).reduce((x, c) => x + c.abonos, 0), 0))}</td>
                                          )}
                                          <td className="pl-4 text-right tabular-nums">{clp(total)}</td>
                                        </tr>
                                      </tfoot>
                                    )}
                                  </table>
                                  <p className="mt-1 text-[11px] text-muted-foreground">
                                    {esTar
                                      ? "Compras pagadas con tarjeta (comprobante Pago_Con_TC), por cuota: saldo aún no pagado a la tarjeta en la cuenta 2.1.1010.30.20 Tarjeta Visa Empresa."
                                      : "Saldo contable por documento en Defontana, con el detalle de cada cuota: lo cargado (deuda), lo abonado y el saldo, según el informe «Documentos sin saldar» de la ficha. Un saldo negativo es un monto a favor."}
                                  </p>
                                </>
                              );
                            })()
                          )}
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
  );

  return (
    <div className="space-y-4">
      {/* Resumen: las tarjetas también filtran la tabla (solo cambia lo que se ve, no los datos). */}
      {!elegido && lista && lista.length > 0 && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <div className="rounded-xl border border-border bg-card p-3.5 shadow-sm">
            <div className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Línea pactada total</div>
            <div className="mt-1 text-xl font-extrabold tabular-nums text-primary">{clp(totales.pactada)}</div>
            <div className="text-[11px] text-muted-foreground">{totales.conLinea} proveedores con línea</div>
          </div>
          <div className="rounded-xl border border-border bg-card p-3.5 shadow-sm">
            <div className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Usada / disponible</div>
            <div className="mt-1 text-xl font-extrabold tabular-nums text-primary">{clp(totales.disponible)}</div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-200">
              <div className="h-full bg-primary" style={{ width: `${totales.pctUsada}%` }} />
            </div>
            <div className="mt-0.5 text-[11px] text-muted-foreground">{totales.pctUsada.toFixed(0)}% usada · {clp(totales.usada)}</div>
          </div>
          {(
            [
              ["critico", "Línea crítica", "≥ 90% usada"],
              ["atencion", "En atención", "70% a 90% usada"],
              ["ok", "Holgados", "< 70% usada"],
            ] as const
          ).map(([k, titulo, sub]) => {
            const activo = filtro === k;
            return (
              <button
                key={k}
                type="button"
                onClick={() => setFiltro(activo ? "todos" : k)}
                aria-pressed={activo}
                title={activo ? "Quitar filtro" : "Filtrar la tabla"}
                className={`rounded-xl border bg-card p-3.5 text-left shadow-sm transition hover:shadow-md ${activo ? "border-primary ring-2 ring-primary/30" : "border-border"}`}
              >
                <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                  <span className={`h-2 w-2 rounded-full ${ESTILO_ESTADO[k].punto}`} />
                  {titulo}
                </div>
                <div className="mt-1 text-xl font-extrabold tabular-nums text-primary">{totales.cuenta[k]}</div>
                <div className="text-[11px] text-muted-foreground">{sub}</div>
              </button>
            );
          })}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full max-w-md">
          <svg viewBox="0 0 24 24" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <input
            type="search"
            value={texto}
            onChange={(e) => {
              setTexto(e.target.value);
              if (elegido) setElegido(null);
            }}
            placeholder="Buscar proveedor por nombre o RUT…"
            aria-label="Buscar proveedor"
            className="w-full rounded-lg border border-border bg-card py-2 pl-9 pr-3 text-sm shadow-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20"
          />
        {elegido && (
          <button type="button" onClick={limpiarBusqueda} className="mt-1 text-xs font-semibold text-primary hover:underline">
            ✕ Quitar búsqueda y volver a los proveedores con línea
          </button>
        )}
        {texto.trim().length >= 2 && (sugerencias.length > 0 || buscando) && !elegido && (
          <ul className="absolute z-10 mt-1 max-h-72 w-full overflow-auto rounded-lg border border-border bg-card shadow-lg">
            {sugerencias.length === 0 && <li className="px-3 py-2 text-xs text-muted-foreground">Buscando…</li>}
            {sugerencias.map((s) => (
              <li key={s.rut}>
                <button type="button" onClick={() => void elegir(s)} className="block w-full px-3 py-2 text-left hover:bg-muted">
                  <span className="block text-sm font-semibold">{s.nombre}</span>
                  <span className="block text-[11px] text-muted-foreground">
                    {s.rut}
                    {s.giro ? ` · ${s.giro}` : ""}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {texto.trim().length >= 2 && !buscando && sugerencias.length === 0 && !elegido && !calculandoElegido && (
          <p className="mt-1 text-xs text-muted-foreground">Sin coincidencias en la lista de proveedores.</p>
        )}
        </div>

        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground">
            <span className={`h-2 w-2 rounded-full ${actualizando || cargando || !calculado ? "animate-pulse bg-amber-500" : "bg-emerald-500"}`} />
            {calculado
              ? `Calculado a las ${new Date(calculado).toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit" })}${actualizando ? " · actualizando…" : ""}`
              : "Calculando desde Defontana…"}
          </span>
          <button
            type="button"
            onClick={() => {
              void cargar(true);
              for (const p of lista ?? []) void cargarConvenios(p.rut, true);
            }}
            disabled={cargando}
            className="rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-semibold shadow-sm hover:bg-muted disabled:opacity-60"
          >
            {cargando ? "Calculando…" : "↻ Recalcular"}
          </button>
        </div>
      </div>
      {filtro !== "todos" && !elegido && (
        <p className="text-xs text-muted-foreground">
          Mostrando solo: <strong className="text-foreground">{ESTILO_ESTADO[filtro].etiqueta}</strong> ·{" "}
          <button type="button" onClick={() => setFiltro("todos")} className="font-semibold text-primary hover:underline">
            ✕ Ver todos
          </button>
        </p>
      )}
      {calculandoElegido && <p className="text-xs text-muted-foreground">Calculando {calculandoElegido} desde Defontana… puede tardar unos segundos.</p>}
      {errorBusqueda && <p className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">{errorBusqueda}</p>}

      {error && <p className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}

      {renderTabla(listaVista ?? [], false)}

      <details className="rounded-xl border border-border bg-card px-4 py-3 text-xs text-muted-foreground shadow-sm">
        <summary className="cursor-pointer select-none font-semibold text-foreground">Cómo se calcula (reglas y notas)</summary>
      <p className="mt-2 leading-relaxed">
        Línea disponible = línea pactada − facturas pendientes de pago − cheques por pagar − tarjeta de crédito por pagar + anticipos a proveedores (cuenta 1.1.1040.50.02, saldo sin aplicar del año en curso) (cheques ya emitidos y aún no
        cobrados, como en el informe por análisis de la cuenta Cheques por pagar). Las OCs sin consumir se muestran como
        información y no se descuentan. Regla de los cheques: se cuentan los emitidos y no cobrados (restando los EGRESO de cobro); un cheque vencido hace más de 30 días se da por cobrado y no se cuenta. Esta regla es provisoria: hay que cotejarla con el informe por análisis de contabilidad. La línea pactada se edita desde las estadísticas comerciales (ícono de gráfico junto a las OC); el resto sale de
        Defontana. Convenios especiales: cada OC elegida se muestra aparte, con su monto como línea pactada y lo que se debe por sus facturas y anticipos. Un cheque o cuota de tarjeta paga varias facturas a la vez, así que se reparte en proporción a lo que cada factura aportó al comprobante de pago.
      </p>
      </details>
      {estadisticas && (
        <EstadisticasProveedor
          nombre={estadisticas.nombre}
          rut={estadisticas.rut}
          facturas={estadisticas.facturasPendientes}
          cheques={estadisticas.chequesPendientes}
          tarjeta={estadisticas.tarjetaPendiente === undefined ? 0 : estadisticas.tarjetaPendiente}
          anticipos={estadisticas.anticipos ?? null}
          ocVivas={estadisticas.ocsSinConsumir}
          lineaPactada={estadisticas.lineaPactada}
          onLineaCambiada={(monto) => {
            const cambiar = (p: Proveedor) => (p.rut === estadisticas.rut ? { ...p, lineaPactada: monto } : p);
            setDatos((d) => (d ? d.map(cambiar) : d));
            setElegido((e) => (e ? cambiar(e) : e));
            setEstadisticas((e) => (e ? cambiar(e) : e));
            // Quien queda con línea entra a la lista principal (y quien queda sin línea sale): se vuelve a leer sin avisar.
            void cargar(false, true);
          }}
          onCerrar={() => setEstadisticas(null)}
        />
      )}
      {verConvenios && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-primary/50 p-3 backdrop-blur-[2px]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setVerConvenios(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") setVerConvenios(null);
          }}
        >
          <div
            tabIndex={-1}
            ref={(el) => el?.focus()}
            role="dialog"
            aria-modal="true"
            aria-label={`Convenios especiales de ${verConvenios.nombre}`}
            className="flex max-h-[92dvh] w-full max-w-[1500px] flex-col rounded-2xl bg-card p-4 text-card-foreground shadow-2xl outline-none xl:p-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-extrabold uppercase tracking-wide text-primary">
                  Convenios especiales
                  <span className="ml-2 text-sm font-semibold normal-case tracking-normal text-muted-foreground">
                    <strong className="text-base font-extrabold text-foreground">{verConvenios.nombre}</strong> · {verConvenios.rut}
                  </span>
                </h3>
                <p className="text-xs text-muted-foreground">
                  Cada OC con su monto como línea pactada. Un cheque o cuota de tarjeta se reparte entre las facturas que pagó, en proporción a su monto.
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelector(verConvenios)}
                  className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-primary hover:bg-blue-50"
                >
                  + Elegir OC
                </button>
                <button
                  type="button"
                  onClick={() => void cargarConvenios(verConvenios.rut, true)}
                  disabled={convenios[rutKey(verConvenios.rut)]?.cargando}
                  className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold hover:bg-muted disabled:opacity-60"
                >
                  {convenios[rutKey(verConvenios.rut)]?.cargando ? "Calculando…" : "↻ Recalcular"}
                </button>
                <button type="button" onClick={() => setVerConvenios(null)} aria-label="Cerrar" className="h-8 w-8 rounded-lg text-muted-foreground hover:bg-muted">
                  ✕
                </button>
              </div>
            </div>
            {convenios[rutKey(verConvenios.rut)]?.error && (
              <p className="mt-2 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">{convenios[rutKey(verConvenios.rut)]!.error}</p>
            )}
            <div className="mt-3 min-h-0 flex-1 overflow-y-auto">
              {convenios[rutKey(verConvenios.rut)]?.cargando && filasDeConvenios(verConvenios).length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">Calculando los convenios con los datos de Defontana… puede tardar un poco.</p>
              ) : filasDeConvenios(verConvenios).length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">Sin convenios especiales. Usa «+ Elegir OC».</p>
              ) : (
                renderTabla(filasDeConvenios(verConvenios), true)
              )}
            </div>
          </div>
        </div>
      )}
      {selector && (
        <ConveniosEspecialesDialogo
          nombre={selector.nombre}
          rut={selector.rut}
          seleccionInicial={convenios[rutKey(selector.rut)]?.ocs ?? []}
          onGuardado={() => {
            const rut = selector.rut;
            setSelector(null);
            void cargarConvenios(rut, true);
          }}
          onCerrar={() => setSelector(null)}
        />
      )}
      {verComprobante && (
        <DialogoComprobante titulo={verComprobante.titulo} consulta={verComprobante.consulta} onCerrar={() => setVerComprobante(null)} />
      )}
    </div>
  );
}
