"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  backlog,
  ciclo,
  derivarTodos,
  enPeriodo,
  metricas,
  motivosAnulacion,
  periodoAnterior,
  ranking,
  serieMensual,
  type Derivado,
  type FilaRanking,
  type InfoOcKpi,
  type PedidoKpi,
  type Periodo,
} from "@/lib/kpis";
import type { OCKpi } from "@/app/api/pedidos/kpi-oc/route";
import {
  ComboMensual,
  Dona,
  Sparkline,
  TONE_BG,
  VolumenChart,
  type PuntoVolumen,
  type Tone,
} from "@/components/kpis/charts";

type PeriodoClave = "mes" | "30" | "90" | "todo";

const PERIODOS: { clave: PeriodoClave; label: string }[] = [
  { clave: "mes", label: "Este mes" },
  { clave: "30", label: "30 días" },
  { clave: "90", label: "90 días" },
  { clave: "todo", label: "Todo" },
];

const cardClass = "rounded-2xl border border-border bg-card shadow-sm";
// Pocos pedidos medidos: el porcentaje se mueve mucho con uno solo.
const MIN_MUESTRA = 10;
// Bajo este % de urgentes a tiempo la tarjeta se marca como advertencia.
const META_URGENTES = 80;
/** ¿Alguno de los dos períodos tiene muy pocos pedidos medidos? */
const chica = (a: number, b: number) => a < MIN_MUESTRA || b < MIN_MUESTRA;

function periodoDe(clave: PeriodoClave): Periodo | null {
  const hoy = new Date();
  const h = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
  if (clave === "mes") return { desde: new Date(h.getFullYear(), h.getMonth(), 1), hasta: h };
  if (clave === "todo") return null;
  const dias = Number(clave);
  return { desde: new Date(h.getFullYear(), h.getMonth(), h.getDate() - (dias - 1)), hasta: h };
}

const num = (n: number, dec = 0) =>
  n.toLocaleString("es-CL", { minimumFractionDigits: 0, maximumFractionDigits: dec });
const dias = (n: number | null) => (n === null ? "—" : `${num(n, 1)} d`);
const porc = (n: number | null) => (n === null ? "—" : `${num(n)}%`);

function Delta({
  actual,
  previo,
  menorMejor = false,
  neutro = false,
  apagado = false,
  unidad = "",
  dec = 0,
}: {
  actual: number | null;
  previo: number | null;
  menorMejor?: boolean;
  /** Para volúmenes: subir o bajar no es bueno ni malo. */
  neutro?: boolean;
  /** Muestra muy chica en alguno de los dos períodos: se ve en gris, sin juicio. */
  apagado?: boolean;
  unidad?: string;
  dec?: number;
}) {
  if (actual === null || previo === null) return null;
  const d = actual - previo;
  const base = "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold";
  if (Math.abs(d) < 0.05) {
    return <span className={`${base} bg-muted text-muted-foreground`}>＝ sin cambio</span>;
  }
  const mejor = menorMejor ? d < 0 : d > 0;
  const color =
    apagado || neutro
      ? "bg-muted text-muted-foreground"
      : mejor
        ? "bg-success-surface text-success"
        : "bg-destructive/10 text-destructive";
  return (
    <span
      className={`${base} ${color}`}
      title={apagado ? "Pocos pedidos medidos: la variación no es confiable." : "Variación contra el período de comparación"}
    >
      {d > 0 ? "▲" : "▼"} {num(Math.abs(d), dec)}
      {unidad}
    </span>
  );
}

/** Valor grande con la unidad (d, %) más chica al lado. */
function ValorGrande({ valor }: { valor: string }) {
  const m = /^(.*?)\s?(d|%)$/.exec(valor);
  if (!m) return <>{valor}</>;
  return (
    <>
      {m[1]}
      <span className="ml-0.5 text-xl font-bold text-muted-foreground">{m[2]}</span>
    </>
  );
}

function KpiCard({
  titulo,
  valor,
  sub,
  n,
  ayuda,
  delta,
  alerta,
  serie,
  tone = "accent",
  progreso,
  meta,
}: {
  titulo: string;
  valor: string;
  sub?: string;
  n?: number;
  ayuda: string;
  delta?: ReactNode;
  /** Texto de advertencia: pinta la tarjeta para que no pase desapercibida. */
  alerta?: string;
  serie?: (number | null)[];
  tone?: Tone;
  /** 0–100: barra de progreso bajo el valor (indicadores en %). */
  progreso?: number | null;
  meta?: number;
}) {
  return (
    <div
      className={`group relative flex flex-col gap-2 overflow-hidden rounded-2xl border p-4 shadow-sm transition-shadow hover:shadow-md ${
        alerta ? "border-warning/50 bg-warning-surface" : "border-border bg-card"
      }`}
      title={ayuda}
    >
      <span aria-hidden className={`absolute inset-x-0 top-0 h-1 ${alerta ? "bg-warning" : TONE_BG[tone]}`} />
      <div className="flex items-start justify-between gap-2 pt-1">
        <div className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{titulo}</div>
        <span
          aria-hidden
          className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-muted text-[10px] font-bold text-muted-foreground"
        >
          i
        </span>
      </div>
      <div className="flex items-end justify-between gap-2">
        <div className="text-4xl font-extrabold leading-none tracking-tight text-primary">
          <ValorGrande valor={valor} />
        </div>
        {serie && <Sparkline valores={serie} tone={alerta ? "warning" : tone} />}
      </div>
      {progreso !== undefined && progreso !== null && (
        <div className="relative h-1.5 rounded-full bg-muted">
          <div
            className={`h-1.5 rounded-full ${alerta ? "bg-warning" : TONE_BG[tone]}`}
            style={{ width: `${Math.min(100, Math.max(0, progreso))}%` }}
          />
          {meta !== undefined && (
            <span
              aria-hidden
              title={`Meta ${meta}%`}
              className="absolute -top-1 h-3.5 w-0.5 rounded bg-primary"
              style={{ left: `${meta}%` }}
            />
          )}
        </div>
      )}
      {alerta && <div className="text-[11px] font-bold text-warning">⚠ {alerta}</div>}
      {sub && <div className="text-xs leading-snug text-muted-foreground">{sub}</div>}
      <div className="mt-auto flex flex-wrap items-center justify-between gap-x-2 gap-y-1 pt-1">
        {delta ?? <span />}
        {n !== undefined && (
          <span
            className={`text-[11px] ${n < MIN_MUESTRA ? "font-semibold text-warning" : "text-muted-foreground"}`}
          >
            {n === 0 ? "sin datos" : `n = ${n}${n < MIN_MUESTRA ? " · pocos datos" : ""}`}
          </span>
        )}
      </div>
    </div>
  );
}

function Seccion({
  titulo,
  nota,
  className = "",
  accion,
  children,
}: {
  titulo: string;
  nota?: string;
  className?: string;
  accion?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className={`${cardClass} flex flex-col p-4 sm:p-5 ${className}`}>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <span aria-hidden className="mt-0.5 h-4 w-1 shrink-0 rounded-full bg-brand" />
          <div>
            <h2 className="text-sm font-extrabold tracking-tight text-primary">{titulo}</h2>
            {nota && <p className="text-xs text-muted-foreground">{nota}</p>}
          </div>
        </div>
        {accion}
      </div>
      {children}
    </section>
  );
}

function Leyenda({ items }: { items: { label: string; tone: Tone; linea?: boolean }[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1.5">
          <span
            aria-hidden
            className={`${i.linea ? "h-0.5 w-3.5" : "h-2.5 w-2.5 rounded-sm"} ${TONE_BG[i.tone]}`}
          />
          {i.label}
        </span>
      ))}
    </div>
  );
}

type Detalle = {
  titulo: string;
  sub?: string;
  lista: Derivado[];
  /** Qué se mira primero: lo más reciente, lo más antiguo o lo más atrasado. */
  orden: "recientes" | "antiguos" | "atraso";
};

/** Número clicable: abre el detalle de los pedidos que lo componen. Con 0 queda como texto. */
function Clic({
  n,
  onClick,
  className = "",
  children,
}: {
  n: number;
  onClick: () => void;
  className?: string;
  children: ReactNode;
}) {
  if (n === 0) return <span className={className}>{children}</span>;
  return (
    <button
      type="button"
      onClick={onClick}
      title="Ver los pedidos"
      className={`cursor-pointer rounded px-1.5 py-0.5 underline decoration-dotted decoration-muted-foreground/60 underline-offset-4 transition-colors hover:bg-brand/25 hover:decoration-primary ${className}`}
    >
      {children}
    </button>
  );
}

const ESTADO_CHIP: Record<Derivado["estado"], { label: string; clase: string; tone: Tone }> = {
  pendiente: { label: "Pendiente", clase: "bg-warning-surface text-warning", tone: "warning" },
  parcial: { label: "Parcial", clase: "bg-accent/10 text-accent", tone: "accent" },
  completo: { label: "Completo", clase: "bg-success-surface text-success", tone: "success" },
  cerrado: { label: "Cerrado", clase: "bg-muted text-secondary", tone: "slate" },
  anulado: { label: "Anulado", clase: "bg-destructive/10 text-destructive", tone: "destructive" },
};

const fecha = (d: Date | null) =>
  d ? d.toLocaleDateString("es-CL", { day: "2-digit", month: "2-digit", year: "numeric" }) : "—";

/** Panel lateral con los pedidos detrás de un número; Escape o clic afuera lo cierra. */
function PanelDetalle({ detalle, onCerrar }: { detalle: Detalle; onCerrar: () => void }) {
  const cerrarRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cerrarRef.current?.focus();
    const alTeclear = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCerrar();
    };
    window.addEventListener("keydown", alTeclear);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", alTeclear);
      document.body.style.overflow = overflow;
    };
  }, [onCerrar]);

  const lista = useMemo(() => {
    const l = [...detalle.lista];
    if (detalle.orden === "atraso") l.sort((a, b) => (b.diasAtraso ?? 0) - (a.diasAtraso ?? 0));
    else if (detalle.orden === "antiguos") l.sort((a, b) => a.creado.getTime() - b.creado.getTime());
    else l.sort((a, b) => b.creado.getTime() - a.creado.getTime());
    return l;
  }, [detalle]);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-primary/40 backdrop-blur-[1px]" onClick={onCerrar}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={detalle.titulo}
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-md flex-col border-l-4 border-l-brand bg-background shadow-2xl"
      >
        <header className="flex items-start justify-between gap-3 border-b border-border bg-card px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate text-base font-extrabold tracking-tight text-primary">{detalle.titulo}</h2>
            <p className="text-xs text-muted-foreground">
              {lista.length} {lista.length === 1 ? "pedido" : "pedidos"}
              {detalle.sub ? ` · ${detalle.sub}` : ""}
            </p>
          </div>
          <button
            ref={cerrarRef}
            type="button"
            onClick={onCerrar}
            aria-label="Cerrar"
            className="shrink-0 rounded-lg border border-border px-2.5 py-1 text-sm font-semibold text-secondary hover:bg-muted"
          >
            ✕
          </button>
        </header>

        <ul className="flex-1 space-y-2.5 overflow-y-auto p-3">
          {lista.map((d) => {
            const chip = ESTADO_CHIP[d.estado];
            return (
              <li key={d.p.pedidoId} className="rounded-lg border border-border bg-card p-3 shadow-sm">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-sm font-extrabold text-primary">{d.p.pedidoId}</span>
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${chip.clase}`}>{chip.label}</span>
                  {d.p.urgente && (
                    <span className="rounded-full bg-brand px-2 py-0.5 text-[11px] font-bold text-brand-foreground">
                      Urgente
                    </span>
                  )}
                  {d.diasAtraso !== null && (
                    <span className="text-[11px] font-bold text-destructive">
                      ⚠ {d.diasAtraso} {d.diasAtraso === 1 ? "día" : "días"} de atraso
                    </span>
                  )}
                </div>
                <div className="mt-1 text-xs font-medium text-card-foreground">
                  {d.p.solicitante || "—"} · {d.p.area || "—"}
                </div>
                <div className="text-xs text-muted-foreground">
                  {d.p.centroNegocio || "—"}
                  {d.p.presupuesto ? ` · Presupuesto ${d.p.presupuesto}` : ""}
                </div>
                <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
                  <span>
                    Pedido: <b className="text-card-foreground">{fecha(d.creado)}</b>
                  </span>
                  <span>
                    Entrega pedida: <b className="text-card-foreground">{fecha(d.prometida)}</b>
                  </span>
                  <span>
                    {d.edadDias} {d.edadDias === 1 ? "día" : "días"} desde que se pidió
                  </span>
                </div>
                {d.p.motivoEstado && (
                  <div className="mt-1 text-[11px] italic text-muted-foreground">Motivo: {d.p.motivoEstado}</div>
                )}
                <Link
                  href={`/gestion-pedidos?pedido=${encodeURIComponent(d.p.pedidoId)}`}
                  className="mt-2 inline-flex h-8 items-center rounded-lg bg-brand px-3 text-xs font-bold text-brand-foreground shadow-sm transition-colors hover:bg-brand-hover"
                >
                  Gestionar este pedido →
                </Link>
                <details className="mt-2">
                  <summary className="cursor-pointer text-xs font-semibold text-accent">
                    {d.p.items.length} {d.p.items.length === 1 ? "artículo" : "artículos"}
                  </summary>
                  <ul className="mt-1.5 space-y-1">
                    {d.p.items.map((it, i) => {
                      const rec = it.cantidadRecibida;
                      const punto = rec === null ? "bg-warning" : rec >= it.cantidad ? "bg-success" : "bg-accent";
                      return (
                        <li key={i} className="flex items-start gap-2 text-xs">
                          <span aria-hidden className={`mt-1 h-2 w-2 shrink-0 rounded-full ${punto}`} />
                          <span className="min-w-0 flex-1 text-card-foreground">{it.nombre || "(sin nombre)"}</span>
                          <span className="shrink-0 tabular-nums text-muted-foreground">
                            {rec === null ? `sin recibir de ${num(it.cantidad)}` : `${num(rec)} de ${num(it.cantidad)}`}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </details>
              </li>
            );
          })}
        </ul>
      </aside>
    </div>
  );
}

type DimRanking = "area" | "centro" | "solicitante";

function TablaRanking({
  filas,
  filtrable,
  onFiltrar,
  onAbrir,
}: {
  filas: FilaRanking[];
  /** Si se puede filtrar el tablero por el nombre de la fila. */
  filtrable: boolean;
  onFiltrar: (clave: string) => void;
  onAbrir: (d: Detalle) => void;
}) {
  const max = Math.max(1, ...filas.map((f) => f.creados));
  if (filas.length === 0) return <p className="py-6 text-center text-sm text-muted-foreground">Sin pedidos en el período.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-left text-sm">
        <thead>
          <tr className="border-b border-border text-[11px] uppercase tracking-wide text-muted-foreground">
            <th className="py-2 pr-3 font-semibold">Nombre · pedidos</th>
            <th className="px-2 py-2 text-right font-semibold">A bodega</th>
            <th className="px-2 py-2 font-semibold">A tiempo</th>
            <th className="px-2 py-2 text-right font-semibold">Abiertos</th>
            <th className="py-2 pl-2 text-right font-semibold">Atrasados</th>
          </tr>
        </thead>
        <tbody>
          {filas.map((f) => {
            const abrirTodos = () =>
              onAbrir({ titulo: f.clave, sub: "Todos sus pedidos del período", lista: f.pedidos, orden: "recientes" });
            const tone: Tone =
              f.aTiempoBodega === null ? "slate" : f.aTiempoBodega >= 85 ? "success" : f.aTiempoBodega >= 70 ? "warning" : "destructive";
            return (
              <tr key={f.clave} className="border-b border-border/60 transition-colors last:border-0 hover:bg-muted/50">
                <td className="max-w-[320px] py-2 pr-3">
                  <div className="flex items-center justify-between gap-2">
                    {filtrable && f.clave !== "(sin dato)" ? (
                      <button
                        type="button"
                        onClick={() => onFiltrar(f.clave)}
                        className="block min-w-0 cursor-pointer truncate rounded text-left font-semibold text-card-foreground hover:text-accent hover:underline"
                        title={`Filtrar todo el tablero por ${f.clave}`}
                      >
                        {f.clave}
                      </button>
                    ) : (
                      <span className="truncate font-semibold text-card-foreground">{f.clave}</span>
                    )}
                    <Clic n={f.creados} onClick={abrirTodos} className="shrink-0 font-bold tabular-nums text-primary">
                      {f.creados}
                    </Clic>
                  </div>
                  <div className="mt-1 h-1.5 rounded-full bg-muted">
                    <div className="h-1.5 rounded-full bg-accent" style={{ width: `${(f.creados / max) * 100}%` }} />
                  </div>
                </td>
                <td className="px-2 py-2 text-right tabular-nums">{dias(f.diasBodegaMediana)}</td>
                <td className="px-2 py-2">
                  {f.aTiempoBodega === null ? (
                    <span className="text-muted-foreground">—</span>
                  ) : (
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 w-16 rounded-full bg-muted">
                        <div className={`h-1.5 rounded-full ${TONE_BG[tone]}`} style={{ width: `${f.aTiempoBodega}%` }} />
                      </div>
                      <span className="w-9 font-semibold tabular-nums">{porc(f.aTiempoBodega)}</span>
                      {f.nATiempo < 5 && (
                        <span className="text-[10px] text-warning" title={`Solo ${f.nATiempo} pedidos medidos`}>
                          n={f.nATiempo}
                        </span>
                      )}
                    </div>
                  )}
                </td>
                <td className="px-2 py-2 text-right tabular-nums">
                  <Clic
                    n={f.abiertos}
                    onClick={() =>
                      onAbrir({
                        titulo: `Abiertos · ${f.clave}`,
                        sub: "Pedidos sin recibir por completo",
                        lista: f.pedidos.filter((d) => d.estado === "pendiente" || d.estado === "parcial"),
                        orden: "antiguos",
                      })
                    }
                  >
                    {f.abiertos}
                  </Clic>
                </td>
                <td
                  className={`py-2 pl-2 text-right font-semibold tabular-nums ${f.atrasados > 0 ? "text-destructive" : "text-muted-foreground"}`}
                >
                  <Clic
                    n={f.atrasados}
                    onClick={() =>
                      onAbrir({
                        titulo: `Atrasados · ${f.clave}`,
                        sub: "Abiertos con la fecha de entrega pedida ya vencida",
                        lista: f.pedidos.filter((d) => d.atrasado),
                        orden: "atraso",
                      })
                    }
                  >
                    {f.atrasados}
                  </Clic>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Pedidos por día (rangos cortos), semana o mes (rangos largos), con urgentes aparte. */
function volumen(ds: Derivado[], per: Periodo | null): PuntoVolumen[] {
  const hoy = new Date();
  const h = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
  const minCreado = ds.length ? new Date(Math.min(...ds.map((d) => d.creado.getTime()))) : h;
  const desde = per ? per.desde : minCreado;
  const hasta = per ? per.hasta : h;
  const nDias = Math.round((hasta.getTime() - desde.getTime()) / 864e5) + 1;
  const modo: "dia" | "semana" | "mes" = nDias <= 45 ? "dia" : nDias <= 200 ? "semana" : "mes";

  const inicio = (d: Date) => {
    if (modo === "dia") return new Date(d.getFullYear(), d.getMonth(), d.getDate());
    if (modo === "mes") return new Date(d.getFullYear(), d.getMonth(), 1);
    const dow = (d.getDay() + 6) % 7; // lunes = 0
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() - dow);
  };
  const siguiente = (d: Date) =>
    modo === "dia"
      ? new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)
      : modo === "semana"
        ? new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7)
        : new Date(d.getFullYear(), d.getMonth() + 1, 1);

  const cuentas = new Map<number, { n: number; urg: number }>();
  for (const d of ds) {
    const k = inicio(d.creado).getTime();
    const c = cuentas.get(k) ?? { n: 0, urg: 0 };
    c.n++;
    if (d.p.urgente) c.urg++;
    cuentas.set(k, c);
  }
  const puntos: PuntoVolumen[] = [];
  for (let d = inicio(desde); d.getTime() <= hasta.getTime() && puntos.length < 400; d = siguiente(d)) {
    const c = cuentas.get(d.getTime()) ?? { n: 0, urg: 0 };
    const corto =
      modo === "mes"
        ? d.toLocaleDateString("es-CL", { month: "short", year: "2-digit" })
        : d.toLocaleDateString("es-CL", { day: "numeric", month: "short" });
    const titulo =
      modo === "dia"
        ? d.toLocaleDateString("es-CL", { weekday: "long", day: "numeric", month: "long" })
        : modo === "semana"
          ? `Semana del ${d.toLocaleDateString("es-CL", { day: "numeric", month: "long" })}`
          : d.toLocaleDateString("es-CL", { month: "long", year: "numeric" });
    puntos.push({ etiqueta: corto, titulo, n: c.n, urg: c.urg });
  }
  return puntos;
}

const csv = (v: string | number | boolean | null) => `"${String(v ?? "").replace(/"/g, '""')}"`;

function exportarCsv(ds: Derivado[]) {
  const cab = [
    "Pedido", "Fecha pedido", "Solicitante", "Área", "Centro de negocio", "N° presupuesto", "Estado", "Urgente",
    "Entrega pedida", "Días a bodega", "A tiempo en bodega", "A tiempo al solicitante", "Días de atraso",
  ];
  const filas = ds.map((d) => [
    d.p.pedidoId, d.creado.toISOString().slice(0, 10), d.p.solicitante, d.p.area, d.p.centroNegocio,
    d.p.presupuesto ?? "", ESTADO_CHIP[d.estado].label, d.p.urgente ? "Sí" : "No",
    d.prometida ? d.prometida.toISOString().slice(0, 10) : "", d.diasBodega,
    d.aTiempoBodega === null ? "" : d.aTiempoBodega ? "Sí" : "No",
    d.aTiempoEntrega === null ? "" : d.aTiempoEntrega ? "Sí" : "No", d.diasAtraso,
  ]);
  const texto = "﻿" + [cab, ...filas].map((f) => f.map(csv).join(";")).join("\r\n");
  const url = URL.createObjectURL(new Blob([texto], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `kpis-pedidos-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function Esqueleto() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Calculando KPIs">
      <div className="h-14 animate-pulse rounded-2xl bg-muted" />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="h-40 animate-pulse rounded-2xl bg-muted" />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="h-80 animate-pulse rounded-2xl bg-muted xl:col-span-8" />
        <div className="h-80 animate-pulse rounded-2xl bg-muted xl:col-span-4" />
      </div>
    </div>
  );
}

export default function KpisPanel() {
  const [pedidos, setPedidos] = useState<PedidoKpi[] | null>(null);
  const [error, setError] = useState("");
  const [actualizado, setActualizado] = useState<Date | null>(null);
  const [recargando, setRecargando] = useState(false);
  const [periodo, setPeriodo] = useState<PeriodoClave>("mes");
  const [area, setArea] = useState("");
  const [centro, setCentro] = useState("");
  const [solicitante, setSolicitante] = useState("");
  const [soloUrgentes, setSoloUrgentes] = useState(false);
  const [dim, setDim] = useState<DimRanking>("area");
  const [detalle, setDetalle] = useState<Detalle | null>(null);
  const cerrar = useCallback(() => setDetalle(null), []);

  const cargar = useCallback(async (): Promise<{ ok: true; pedidos: PedidoKpi[] } | { ok: false; error: string }> => {
    try {
      const r = await fetch("/api/pedidos", { cache: "no-store" });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d?.error ?? "No se pudieron cargar los pedidos.");
      return { ok: true, pedidos: d.pedidos as PedidoKpi[] };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "Error al cargar." };
    }
  }, []);

  useEffect(() => {
    let cancelado = false;
    cargar().then((r) => {
      if (cancelado) return;
      if (r.ok) {
        setPedidos(r.pedidos);
        setActualizado(new Date());
      } else setError(r.error);
    });
    return () => {
      cancelado = true;
    };
  }, [cargar]);

  const recargar = async () => {
    setRecargando(true);
    const r = await cargar();
    if (r.ok) {
      setPedidos(r.pedidos);
      setActualizado(new Date());
      setError("");
    } else setError(r.error);
    setRecargando(false);
  };

  const todos = useMemo(() => derivarTodos(pedidos ?? []), [pedidos]);
  const areas = useMemo(
    () => [...new Set(todos.map((d) => d.p.area.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [todos]
  );
  const centros = useMemo(
    () =>
      [
        ...new Set(
          todos
            .filter((d) => !area || d.p.area.trim() === area)
            .map((d) => d.p.centroNegocio.trim())
            .filter(Boolean)
        ),
      ].sort((a, b) => a.localeCompare(b)),
    [todos, area]
  );
  // Todos los filtros del tablero (área, centro, solicitante, urgentes) menos el período.
  const base = useMemo(
    () =>
      todos.filter(
        (d) =>
          (!area || d.p.area.trim() === area) &&
          (!centro || d.p.centroNegocio.trim() === centro) &&
          (!solicitante || d.p.solicitante.trim() === solicitante) &&
          (!soloUrgentes || d.p.urgente)
      ),
    [todos, area, centro, solicitante, soloUrgentes]
  );

  const per = useMemo(() => periodoDe(periodo), [periodo]);
  const actual: Derivado[] = useMemo(() => (per ? enPeriodo(base, per) : base), [base, per]);
  // «Este mes» se compara con los mismos días del mes anterior (no con los
  // 12 días previos, que cruzan de mes); el resto, con el tramo anterior del mismo largo.
  const previoPer = useMemo<Periodo | null>(() => {
    if (!per) return null;
    if (periodo !== "mes") return periodoAnterior(per);
    const y = per.hasta.getFullYear();
    const mes = per.hasta.getMonth();
    const diasMesPrevio = new Date(y, mes, 0).getDate();
    return {
      desde: new Date(y, mes - 1, 1),
      hasta: new Date(y, mes - 1, Math.min(per.hasta.getDate(), diasMesPrevio)),
    };
  }, [per, periodo]);
  // Sin variación si el período anterior empieza antes del primer pedido
  // registrado: compararía contra un tramo incompleto.
  const primerPedido = useMemo(
    () => (todos.length ? Math.min(...todos.map((d) => d.creado.getTime())) : null),
    [todos]
  );
  const previo: Derivado[] | null = useMemo(
    () =>
      previoPer && primerPedido !== null && previoPer.desde.getTime() >= primerPedido
        ? enPeriodo(base, previoPer)
        : null,
    [base, previoPer, primerPedido]
  );

  // Proveedor y fecha de cada OC de los pedidos del período, leídos de Defontana
  // (en tandas). Si no se pueden leer, la sección «Ciclo de compra» no se muestra.
  const [ocs, setOcs] = useState<Record<string, InfoOcKpi>>({});
  const [ocsFalla, setOcsFalla] = useState(false);
  const ocsDelPeriodo = useMemo(
    () =>
      Array.from(
        new Set(
          actual.flatMap((d) => d.p.items.map((i) => i.ocAsociada ?? "")).filter((o) => /^\d+$/.test(o))
        )
      ),
    [actual]
  );
  useEffect(() => {
    const faltan = ocsDelPeriodo.filter((o) => !(o in ocs));
    if (faltan.length === 0) return;
    let vigente = true;
    (async () => {
      for (let i = 0; i < faltan.length; i += 40) {
        const tanda = faltan.slice(i, i + 40);
        try {
          const res = await fetch(`/api/pedidos/oc-proveedor?ocs=${tanda.join(",")}`);
          if (!res.ok) throw new Error();
          const d = (await res.json()) as {
            proveedores?: Record<string, string>;
            fechas?: Record<string, string>;
          };
          if (!vigente) return;
          const lote: Record<string, InfoOcKpi> = {};
          // Las que Defontana no devolvió quedan vacías para no reintentarlas.
          for (const o of tanda) lote[o] = { proveedor: d.proveedores?.[o] ?? "", fecha: d.fechas?.[o] ?? "" };
          setOcs((prev) => ({ ...prev, ...lote }));
        } catch {
          if (vigente) setOcsFalla(true);
          return;
        }
      }
    })();
    return () => {
      vigente = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ocsDelPeriodo]);
  const cargandoOcs = ocsDelPeriodo.some((o) => !(o in ocs));
  const cic = useMemo(() => ciclo(actual, ocs), [actual, ocs]);

  // OC creadas y anuladas, leídas de Defontana (todas las áreas, no solo las de pedidos).
  const [ocKpi, setOcKpi] = useState<OCKpi[] | null>(null);
  const [ocKpiFalla, setOcKpiFalla] = useState(false);
  useEffect(() => {
    let vigente = true;
    fetch("/api/pedidos/kpi-oc")
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!vigente) return;
        if (!r.ok) setOcKpiFalla(true);
        else setOcKpi(d.ocs as OCKpi[]);
      })
      .catch(() => vigente && setOcKpiFalla(true));
    return () => {
      vigente = false;
    };
  }, []);
  const ocResumen = useMemo(() => {
    if (!ocKpi) return null;
    const ymd = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const rango = (p: Periodo | null) => {
      const d = p ? ymd(p.desde) : "";
      const h = p ? ymd(p.hasta) : "9999";
      return ocKpi.filter((o) => o.fecha >= d && o.fecha <= h);
    };
    const resumen = (lista: OCKpi[]) => {
      const anuladas = lista.filter((o) => o.estado === "Anulado");
      return { creadas: lista.length, anuladas };
    };
    const a = resumen(rango(per));
    const p = previoPer ? resumen(rango(previoPer)) : null;
    const conMotivo = new Map<string, number>();
    let sinMotivo = 0;
    for (const o of a.anuladas) {
      if (o.motivo) conMotivo.set(o.motivo, (conMotivo.get(o.motivo) ?? 0) + 1);
      else sinMotivo++;
    }
    return {
      ...a,
      previo: p,
      motivos: [...conMotivo.entries()].sort((x, y) => y[1] - x[1]),
      sinMotivo,
    };
  }, [ocKpi, per, previoPer]);

  const m = useMemo(() => metricas(actual), [actual]);
  const mp = useMemo(() => (previo ? metricas(previo) : null), [previo]);
  const bk = useMemo(() => backlog(base), [base]);
  const mensual = useMemo(() => serieMensual(base), [base]);
  const motivos = useMemo(() => motivosAnulacion(actual), [actual]);
  const rankings = useMemo(
    () => ({
      area: ranking(actual, (d) => d.p.area, 10),
      centro: ranking(actual, (d) => d.p.centroNegocio, 10),
      solicitante: ranking(actual, (d) => d.p.solicitante, 10),
    }),
    [actual]
  );
  const serieVol = useMemo(() => volumen(actual, per), [actual, per]);
  const porEstado = useMemo(() => {
    const c: Record<Derivado["estado"], number> = { pendiente: 0, parcial: 0, completo: 0, cerrado: 0, anulado: 0 };
    for (const d of actual) c[d.estado]++;
    return c;
  }, [actual]);

  // Mapa de calor: áreas con pedidos abiertos × antigüedad.
  const calor = useMemo(() => {
    const filas = new Map<string, Derivado[]>();
    for (const d of bk.lista.abiertos) {
      const k = d.p.area.trim() || "(sin dato)";
      filas.set(k, [...(filas.get(k) ?? []), d]);
    }
    const lista = [...filas.entries()]
      .map(([clave, pedidos]) => ({
        clave,
        pedidos,
        celdas: bk.edades.map((e) => pedidos.filter((d) => e.pedidos.includes(d))),
      }))
      .sort((a, b) => b.pedidos.length - a.pedidos.length)
      .slice(0, 8);
    const max = Math.max(1, ...lista.flatMap((f) => f.celdas.map((c) => c.length)));
    return { lista, max };
  }, [bk]);

  const filtrosActivos = [
    area && { clave: "area", label: `Área: ${area}`, quitar: () => { setArea(""); setCentro(""); } },
    centro && { clave: "centro", label: `Centro: ${centro}`, quitar: () => setCentro("") },
    solicitante && { clave: "sol", label: `Solicitante: ${solicitante}`, quitar: () => setSolicitante("") },
    soloUrgentes && { clave: "urg", label: "Solo urgentes", quitar: () => setSoloUrgentes(false) },
  ].filter(Boolean) as { clave: string; label: string; quitar: () => void }[];
  const limpiar = () => {
    setArea("");
    setCentro("");
    setSolicitante("");
    setSoloUrgentes(false);
  };

  const filtrarPor = (clave: string) => {
    if (dim === "area") {
      setArea(clave);
      setCentro("");
    } else if (dim === "centro") setCentro(clave);
    else setSolicitante(clave);
  };

  if (error && !pedidos) {
    return <div className={`${cardClass} p-6 text-sm text-destructive`}>{error}</div>;
  }
  if (!pedidos) return <Esqueleto />;

  const pctAnulados = m.creados > 0 ? (100 * m.anulados) / m.creados : null;
  const pctUrgentes = m.creados - m.anulados > 0 ? (100 * m.urgentes) / (m.creados - m.anulados) : null;
  const ultimos = mensual.slice(-8);
  const sp = (f: (p: (typeof mensual)[number]) => number | null) => ultimos.map(f);
  const urgBajoMeta =
    m.urgATiempoBodega !== null && m.nUrgATiempo >= MIN_MUESTRA && m.urgATiempoBodega < META_URGENTES;
  const masAntiguo = [...bk.lista.abiertos].sort((a, b) => b.edadDias - a.edadDias)[0];
  const provLento = cic.porProveedor.find((p) => p.n >= 3);
  const maxProv = Math.max(1, ...cic.porProveedor.slice(0, 8).map((p) => p.p90 ?? p.mediana ?? 0));
  const etapas = [
    { clave: "po", label: "Pedido → OC", e: cic.pedidoAOC, tone: "brand" as Tone, txt: "se resuelve" },
    { clave: "ob", label: "OC → bodega", e: cic.ocABodega, tone: "accent" as Tone, txt: "llega" },
    { clave: "bs", label: "Bodega → solicitante", e: cic.bodegaAEntrega, tone: "success" as Tone, txt: "se entrega" },
  ];
  const totalCiclo = etapas.reduce((s, x) => s + (x.e.mediana ?? 0), 0);

  const alertas: { clave: string; texto: string; tone: Tone; onClick?: () => void }[] = [];
  if (bk.atrasados > 0)
    alertas.push({
      clave: "atr",
      texto: `${bk.atrasados} ${bk.atrasados === 1 ? "pedido atrasado" : "pedidos atrasados"}`,
      tone: "destructive",
      onClick: () =>
        setDetalle({
          titulo: "Atrasados hoy",
          sub: "Abiertos con la fecha de entrega pedida ya vencida",
          lista: bk.lista.atrasados,
          orden: "atraso",
        }),
    });
  if (bk.urgentesAbiertos > 0)
    alertas.push({
      clave: "urg",
      texto: `${bk.urgentesAbiertos} ${bk.urgentesAbiertos === 1 ? "urgente abierto" : "urgentes abiertos"}`,
      tone: "warning",
      onClick: () =>
        setDetalle({ titulo: "Urgentes abiertos", sub: "Sin recibir por completo", lista: bk.lista.urgentes, orden: "antiguos" }),
    });
  if (masAntiguo && masAntiguo.edadDias > 30)
    alertas.push({
      clave: "ant",
      texto: `Pedido abierto más antiguo: ${masAntiguo.edadDias} días (${masAntiguo.p.pedidoId})`,
      tone: "warning",
      onClick: () => setDetalle({ titulo: `Pedido ${masAntiguo.p.pedidoId}`, lista: [masAntiguo], orden: "antiguos" }),
    });
  if (urgBajoMeta)
    alertas.push({
      clave: "meta",
      texto: `Urgentes a tiempo en ${porc(m.urgATiempoBodega)}: bajo la meta de ${META_URGENTES}%`,
      tone: "warning",
    });
  if (provLento && (provLento.mediana ?? 0) >= 7)
    alertas.push({
      clave: "prov",
      texto: `Proveedor más lento: ${provLento.proveedor} (${dias(provLento.mediana)})`,
      tone: "accent",
    });

  const alertaClase: Record<Tone, string> = {
    destructive: "border-destructive/30 bg-destructive/10 text-destructive",
    warning: "border-warning/30 bg-warning-surface text-warning",
    accent: "border-accent/30 bg-accent/10 text-accent",
    success: "border-success/30 bg-success-surface text-success",
    slate: "border-border bg-muted text-secondary",
    brand: "border-brand/40 bg-brand/15 text-primary",
  };

  const comparacion = !per
    ? "Todo el historial"
    : previo
      ? periodo === "mes"
        ? "Variación vs. los mismos días del mes anterior"
        : "Variación vs. el período anterior del mismo largo"
      : "Sin comparación: no hay datos completos del período anterior";

  return (
    <div className="space-y-4">
      {/* Barra de filtros */}
      <div className={`${cardClass} flex flex-col gap-3 p-3 sm:p-4`}>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl bg-muted p-1" role="group" aria-label="Período">
            {PERIODOS.map((p) => (
              <button
                key={p.clave}
                type="button"
                onClick={() => setPeriodo(p.clave)}
                aria-pressed={periodo === p.clave}
                className={`rounded-lg px-3.5 py-1.5 text-xs font-bold transition-all ${
                  periodo === p.clave
                    ? "bg-brand text-brand-foreground shadow-sm"
                    : "text-muted-foreground hover:text-primary"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
          <select
            value={area}
            onChange={(e) => {
              setArea(e.target.value);
              setCentro("");
            }}
            aria-label="Filtrar por área"
            className="h-9 rounded-xl border border-border bg-card px-3 text-sm font-medium"
          >
            <option value="">Todas las áreas</option>
            {areas.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
          <select
            value={centro}
            onChange={(e) => setCentro(e.target.value)}
            aria-label="Filtrar por centro de negocio"
            className="h-9 max-w-[260px] rounded-xl border border-border bg-card px-3 text-sm font-medium"
          >
            <option value="">Todos los centros</option>
            {centros.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <button
            type="button"
            aria-pressed={soloUrgentes}
            onClick={() => setSoloUrgentes((v) => !v)}
            className={`h-9 rounded-xl border px-3 text-xs font-bold transition-colors ${
              soloUrgentes
                ? "border-brand bg-brand text-brand-foreground"
                : "border-border bg-card text-secondary hover:bg-muted"
            }`}
          >
            ⚡ Solo urgentes
          </button>
          <div className="ml-auto flex items-center gap-2">
            {actualizado && (
              <span className="hidden text-[11px] text-muted-foreground md:inline">
                Actualizado {actualizado.toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit" })}
              </span>
            )}
            <button
              type="button"
              onClick={recargar}
              disabled={recargando}
              className="h-9 rounded-xl border border-border bg-card px-3 text-xs font-bold text-secondary hover:bg-muted disabled:opacity-60"
            >
              {recargando ? "Actualizando…" : "↻ Actualizar"}
            </button>
            <button
              type="button"
              onClick={() => exportarCsv(actual)}
              disabled={actual.length === 0}
              title="Descarga los pedidos del período y filtros actuales"
              className="h-9 rounded-xl border border-border bg-card px-3 text-xs font-bold text-secondary hover:bg-muted disabled:opacity-60"
            >
              ⤓ Exportar CSV
            </button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>
            <b className="text-primary">{m.creados}</b> pedidos en el período · {comparacion}
          </span>
          {filtrosActivos.map((f) => (
            <button
              key={f.clave}
              type="button"
              onClick={f.quitar}
              title="Quitar este filtro"
              className="inline-flex items-center gap-1.5 rounded-full border border-accent/30 bg-accent/10 px-2.5 py-1 text-[11px] font-semibold text-accent hover:bg-accent/20"
            >
              {f.label} <span aria-hidden>✕</span>
            </button>
          ))}
          {filtrosActivos.length > 1 && (
            <button type="button" onClick={limpiar} className="text-[11px] font-semibold text-secondary underline">
              Limpiar filtros
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-2 text-xs text-destructive">
          No se pudo actualizar: {error}. Se muestran los últimos datos cargados.
        </div>
      )}

      {actual.length === 0 && (
        <div className={`${cardClass} p-10 text-center`}>
          <div className="text-3xl">📭</div>
          <p className="mt-2 text-sm font-bold text-primary">No hay pedidos con estos filtros en el período.</p>
          <p className="text-xs text-muted-foreground">Prueba con otro período o quita algún filtro.</p>
        </div>
      )}

      {/* Requiere atención */}
      <div className={`${cardClass} flex flex-wrap items-center gap-2 px-4 py-3`}>
        <span className="mr-1 text-[11px] font-extrabold uppercase tracking-wide text-primary">Requiere atención</span>
        {alertas.length === 0 ? (
          <span className="rounded-full border border-success/30 bg-success-surface px-3 py-1 text-xs font-semibold text-success">
            ✓ Todo en orden: sin pedidos atrasados ni urgentes abiertos
          </span>
        ) : (
          alertas.map((a) => {
            const clase = `rounded-full border px-3 py-1 text-xs font-bold ${alertaClase[a.tone]}`;
            return a.onClick ? (
              <button key={a.clave} type="button" onClick={a.onClick} className={`${clase} cursor-pointer hover:brightness-95`}>
                {a.texto} →
              </button>
            ) : (
              <span key={a.clave} className={clase}>
                {a.texto}
              </span>
            );
          })
        )}
      </div>

      {/* KPIs del período */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6">
        <KpiCard
          titulo="Pedidos creados"
          valor={num(m.creados)}
          tone="accent"
          sub={`${m.urgentes} urgentes${pctUrgentes !== null ? ` (${num(pctUrgentes)}%)` : ""}`}
          ayuda="Pedidos registrados en el período (incluye anulados)."
          serie={sp((p) => p.creados)}
          delta={mp && <Delta actual={m.creados} previo={mp.creados} neutro />}
        />
        <KpiCard
          titulo="Tiempo a bodega"
          valor={dias(m.diasBodegaMediana)}
          tone="accent"
          sub={`mediana · el 90% llega en ${dias(m.diasBodegaP90)} o menos`}
          n={m.nBodega}
          ayuda="Días desde que se registra el pedido hasta que su última línea llega a bodega. Solo pedidos con todas las líneas ya recibidas."
          serie={sp((p) => p.diasBodegaMediana)}
          delta={
            mp && (
              <Delta
                actual={m.diasBodegaMediana}
                previo={mp.diasBodegaMediana}
                menorMejor
                unidad=" d"
                dec={1}
                apagado={chica(m.nBodega, mp.nBodega)}
              />
            )
          }
        />
        <KpiCard
          titulo="Llegó a bodega a tiempo"
          valor={porc(m.aTiempoBodega)}
          tone="success"
          progreso={m.aTiempoBodega}
          sub="recepción en bodega ≤ fecha de entrega pedida"
          n={m.nATiempoBodega}
          ayuda="Pedidos cuya última línea llegó a bodega a más tardar en la fecha de entrega pedida."
          serie={sp((p) => p.aTiempoBodega)}
          delta={
            mp && (
              <Delta actual={m.aTiempoBodega} previo={mp.aTiempoBodega} unidad=" pp" apagado={chica(m.nATiempoBodega, mp.nATiempoBodega)} />
            )
          }
        />
        <KpiCard
          titulo="Entregado al solicitante a tiempo"
          valor={porc(m.aTiempoEntrega)}
          tone="success"
          progreso={m.aTiempoEntrega}
          sub="entrega al solicitante ≤ fecha de entrega pedida"
          n={m.nATiempoEntrega}
          ayuda="Pedidos con la fecha de entrega al solicitante registrada en todas sus líneas."
          serie={sp((p) => p.aTiempoEntrega)}
          delta={
            mp && (
              <Delta actual={m.aTiempoEntrega} previo={mp.aTiempoEntrega} unidad=" pp" apagado={chica(m.nATiempoEntrega, mp.nATiempoEntrega)} />
            )
          }
        />
        <KpiCard
          titulo="Urgentes a tiempo"
          valor={porc(m.urgATiempoBodega)}
          tone="brand"
          progreso={m.urgATiempoBodega}
          meta={META_URGENTES}
          sub={`mediana a bodega: ${dias(m.urgBodegaMediana)} · todos: ${porc(m.aTiempoBodega)}`}
          n={m.nUrgATiempo}
          alerta={urgBajoMeta ? `bajo la meta de ${META_URGENTES}%` : undefined}
          ayuda="Lo mismo que «Llegó a bodega a tiempo», solo para pedidos marcados como urgentes."
          serie={sp((p) => p.urgATiempoBodega)}
          delta={
            mp && (
              <Delta actual={m.urgATiempoBodega} previo={mp.urgATiempoBodega} unidad=" pp" apagado={chica(m.nUrgATiempo, mp.nUrgATiempo)} />
            )
          }
        />
        <KpiCard
          titulo="Cantidades cumplidas"
          valor={porc(m.cumplimientoCantidades)}
          tone="success"
          progreso={m.cumplimientoCantidades}
          sub="recibido ÷ pedido, en pedidos completos o cerrados"
          n={m.nCumplimiento}
          ayuda="Qué parte de lo pedido se recibió en los pedidos ya terminados. Baja si se cierran pedidos con faltantes."
          serie={sp((p) => p.cumplimientoCantidades)}
          delta={
            mp && (
              <Delta actual={m.cumplimientoCantidades} previo={mp.cumplimientoCantidades} unidad=" pp" apagado={chica(m.nCumplimiento, mp.nCumplimiento)} />
            )
          }
        />
      </div>

      {/* Tendencia + estado */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <Seccion
          titulo="Tendencia mensual"
          nota="Pedidos creados (barras) y % que llegó a bodega a tiempo (línea). No depende del período."
          className="xl:col-span-8"
          accion={
            <Leyenda
              items={[
                { label: "Pedidos", tone: "accent" },
                { label: "% a tiempo", tone: "slate", linea: true },
              ]}
            />
          }
        >
          {mensual.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">Sin datos.</p>
          ) : (
            <ComboMensual
              datos={mensual.slice(-12).map((p) => ({
                mes: p.mes,
                creados: p.creados,
                pct: p.aTiempoBodega,
                mediana: p.diasBodegaMediana,
              }))}
            />
          )}
        </Seccion>
        <Seccion
          titulo="Estado de los pedidos"
          nota="Del período seleccionado. Clic en un estado para ver los pedidos."
          className="xl:col-span-4"
        >
          <Dona
            titulo="Pedidos por estado"
            segmentos={(["pendiente", "parcial", "completo", "cerrado", "anulado"] as const).map((k) => ({
              clave: k,
              label: ESTADO_CHIP[k].label,
              n: porEstado[k],
              tone: ESTADO_CHIP[k].tone,
            }))}
            onElegir={(k) =>
              setDetalle({
                titulo: `Pedidos ${ESTADO_CHIP[k as Derivado["estado"]].label.toLowerCase()}s`,
                sub: "Dentro del período seleccionado",
                lista: actual.filter((d) => d.estado === k),
                orden: k === "pendiente" || k === "parcial" ? "antiguos" : "recientes",
              })
            }
          />
        </Seccion>
      </div>

      {/* Volumen + pendientes */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <Seccion
          titulo="Pedidos creados en el período"
          nota="Línea punteada = promedio. Los urgentes van en amarillo."
          className="xl:col-span-8"
          accion={
            <Leyenda
              items={[
                { label: "Normales", tone: "accent" },
                { label: "Urgentes", tone: "brand" },
              ]}
            />
          }
        >
          <VolumenChart datos={serieVol} />
        </Seccion>

        <Seccion
          titulo="Pendientes hoy"
          nota="Foto actual de lo que falta recibir; no depende del período."
          className="xl:col-span-4"
        >
          <div className="mb-4 grid grid-cols-3 gap-2">
            {(
              [
                ["Abiertos", bk.lista.abiertos, "text-primary", "antiguos"],
                ["Atrasados", bk.lista.atrasados, bk.atrasados > 0 ? "text-destructive" : "text-primary", "atraso"],
                ["Urgentes", bk.lista.urgentes, "text-primary", "antiguos"],
              ] as const
            ).map(([t, lista, c, orden]) => (
              <div key={t} className="rounded-xl bg-muted/60 px-3 py-2">
                <div className="text-3xl font-extrabold leading-tight">
                  <Clic
                    n={lista.length}
                    className={c}
                    onClick={() => setDetalle({ titulo: `${t} hoy`, sub: "Pedidos sin recibir por completo", lista, orden })}
                  >
                    {lista.length}
                  </Clic>
                </div>
                <div className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{t}</div>
              </div>
            ))}
          </div>
          <div className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Antigüedad de los abiertos</div>
          <ul className="mt-2 space-y-1.5">
            {bk.edades.map((e, i) => {
              const tone: Tone = i === 0 ? "success" : i === 1 ? "accent" : i === 2 ? "warning" : "destructive";
              const maxEdad = Math.max(1, ...bk.edades.map((x) => x.n));
              return (
                <li key={e.label}>
                  <button
                    type="button"
                    disabled={e.n === 0}
                    onClick={() =>
                      setDetalle({
                        titulo: `Abiertos de ${e.label}`,
                        sub: "Pedidos sin recibir por completo, según los días desde que se pidieron",
                        lista: e.pedidos,
                        orden: "antiguos",
                      })
                    }
                    title={`${e.n} pedidos abiertos`}
                    className="flex w-full items-center gap-2 rounded-md px-1 py-0.5 text-left text-xs transition-colors enabled:cursor-pointer enabled:hover:bg-brand/20"
                  >
                    <span className="w-20 shrink-0 text-muted-foreground">{e.label}</span>
                    <div className="h-3 flex-1 rounded bg-muted">
                      <div className={`h-3 rounded ${TONE_BG[tone]}`} style={{ width: `${(e.n / maxEdad) * 100}%` }} />
                    </div>
                    <span className="w-6 text-right font-bold tabular-nums">{e.n}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </Seccion>
      </div>

      {/* Ciclo de compra */}
      {!ocsFalla && (
        <Seccion
          titulo="Ciclo de compra"
          nota={
            cargandoOcs
              ? "Leyendo las fechas de las OC en Defontana…"
              : "Cuánto tarda cada paso: pedido → OC → bodega → solicitante (mediana)."
          }
        >
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
            <div className="xl:col-span-5">
              <div className="mb-1 flex items-baseline justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                  Ciclo completo típico
                </span>
                <span className="text-2xl font-extrabold text-primary">{totalCiclo > 0 ? dias(totalCiclo) : "—"}</span>
              </div>
              <div className="flex h-5 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
                {totalCiclo > 0 &&
                  etapas.map((x) => (
                    <div
                      key={x.clave}
                      className={`${TONE_BG[x.tone]} h-full`}
                      style={{ width: `${((x.e.mediana ?? 0) / totalCiclo) * 100}%` }}
                      title={`${x.label}: ${dias(x.e.mediana)}`}
                    />
                  ))}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">Suma de las medianas de cada paso.</p>
              <ol className="mt-3 space-y-2">
                {etapas.map((x, i) => (
                  <li
                    key={x.clave}
                    className="flex items-center gap-3 rounded-xl border border-border bg-muted/40 px-3 py-2"
                    title={x.label}
                  >
                    <span
                      className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-extrabold ${TONE_BG[x.tone]} ${x.tone === "brand" ? "text-brand-foreground" : "text-white"}`}
                    >
                      {i + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold text-primary">{x.label}</div>
                      <div className="text-[11px] text-muted-foreground">
                        el 90% {x.txt} en {dias(x.e.p90)} o menos · n = {x.e.n}
                      </div>
                    </div>
                    <div className="text-2xl font-extrabold text-primary">{dias(x.e.mediana)}</div>
                  </li>
                ))}
              </ol>
            </div>

            <div className="xl:col-span-7">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                  Proveedores: días de la OC a bodega
                </span>
                <Leyenda
                  items={[
                    { label: "Mediana", tone: "accent" },
                    { label: "90% en", tone: "slate" },
                  ]}
                />
              </div>
              {cic.porProveedor.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  {cargandoOcs ? "Cargando…" : "Aún no hay artículos con OC recibidos en este período."}
                </p>
              ) : (
                <ul className="space-y-2">
                  {cic.porProveedor.slice(0, 8).map((p) => (
                    <li key={p.proveedor} className="grid grid-cols-[minmax(0,12rem)_1fr_auto] items-center gap-3 text-xs">
                      <span className="truncate font-semibold text-card-foreground" title={p.proveedor}>
                        {p.proveedor}
                      </span>
                      <div className="relative h-4 rounded bg-muted">
                        <div
                          className="absolute inset-y-0 left-0 rounded bg-secondary/25"
                          style={{ width: `${((p.p90 ?? 0) / maxProv) * 100}%` }}
                        />
                        <div
                          className="absolute inset-y-0 left-0 rounded bg-accent"
                          style={{ width: `${((p.mediana ?? 0) / maxProv) * 100}%` }}
                        />
                      </div>
                      <span className="whitespace-nowrap tabular-nums">
                        <b className="text-primary">{dias(p.mediana)}</b>
                        <span className="text-muted-foreground"> · 90%: {dias(p.p90)} · {p.n} art.</span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </Seccion>
      )}

      {/* Mapa de calor + anulaciones */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <Seccion
          titulo="Dónde están los pedidos abiertos"
          nota="Áreas × antigüedad. Más oscuro = más pedidos. Clic en una celda para verlos."
          className="xl:col-span-8"
        >
          {calor.lista.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">No hay pedidos abiertos. 🎉</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[480px] border-separate border-spacing-1 text-xs">
                <thead>
                  <tr className="text-[11px] uppercase tracking-wide text-muted-foreground">
                    <th className="px-1 text-left font-semibold">Área</th>
                    {bk.edades.map((e) => (
                      <th key={e.label} className="px-1 text-center font-semibold">
                        {e.label}
                      </th>
                    ))}
                    <th className="px-1 text-right font-semibold">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {calor.lista.map((f) => (
                    <tr key={f.clave}>
                      <td className="max-w-[200px] truncate px-1 py-1 font-semibold text-card-foreground" title={f.clave}>
                        {f.clave}
                      </td>
                      {f.celdas.map((c, i) => {
                        const a = c.length / calor.max;
                        return (
                          <td key={i} className="p-0">
                            <button
                              type="button"
                              disabled={c.length === 0}
                              onClick={() =>
                                setDetalle({
                                  titulo: `${f.clave} · ${bk.edades[i].label}`,
                                  sub: "Pedidos abiertos",
                                  lista: c,
                                  orden: "antiguos",
                                })
                              }
                              className="h-10 w-full rounded-lg text-sm font-bold tabular-nums transition-transform enabled:cursor-pointer enabled:hover:scale-[1.04]"
                              style={{
                                backgroundColor: c.length ? `rgba(3,105,161,${0.12 + a * 0.88})` : "var(--color-muted)",
                                color: c.length ? (a > 0.45 ? "#fff" : "#0f172a") : "var(--color-muted-foreground)",
                              }}
                            >
                              {c.length || "·"}
                            </button>
                          </td>
                        );
                      })}
                      <td className="px-1 text-right font-extrabold tabular-nums text-primary">{f.pedidos.length}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Seccion>

        <Seccion titulo="Anulaciones" nota="Pedidos anulados dentro del período." className="xl:col-span-4">
          <div className="mb-3 flex items-baseline gap-2">
            <Clic
              n={m.anulados}
              className="text-4xl font-extrabold text-primary"
              onClick={() =>
                setDetalle({
                  titulo: "Pedidos anulados",
                  sub: "Dentro del período seleccionado",
                  lista: actual.filter((d) => d.estado === "anulado"),
                  orden: "recientes",
                })
              }
            >
              {m.anulados}
            </Clic>
            <span className="text-xs text-muted-foreground">
              {pctAnulados !== null ? `${num(pctAnulados, 1)}% de los creados` : ""}
            </span>
          </div>
          {motivos.length === 0 ? (
            <p className="text-xs text-muted-foreground">Sin anulaciones en este período.</p>
          ) : (
            <ul className="space-y-2 text-xs">
              {motivos.map((x) => (
                <li key={x.motivo}>
                  <div className="flex items-start justify-between gap-3">
                    <span className="text-card-foreground">{x.motivo}</span>
                    <span className="font-bold tabular-nums">{x.n}</span>
                  </div>
                  <div className="mt-1 h-1.5 rounded-full bg-muted">
                    <div
                      className="h-1.5 rounded-full bg-destructive/70"
                      style={{ width: `${(x.n / Math.max(1, motivos[0].n)) * 100}%` }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Seccion>
      </div>

      {/* OC creadas y anuladas */}
      <Seccion
        titulo="Órdenes de compra"
        nota="Todas las OC emitidas en Defontana (cualquier área) dentro del período. No se ve afectado por los filtros de área, centro o solicitante."
      >
        {ocKpiFalla ? (
          <p className="text-xs text-muted-foreground">No se pudieron leer las OC de Defontana. Recarga para reintentar.</p>
        ) : !ocResumen ? (
          <p className="text-xs text-muted-foreground">Consultando Defontana…</p>
        ) : (
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <div className="space-y-4">
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Creadas</div>
                  <div className="text-3xl font-extrabold text-primary">{num(ocResumen.creadas)}</div>
                  <Delta actual={ocResumen.creadas} previo={ocResumen.previo?.creadas ?? null} neutro />
                </div>
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Anuladas</div>
                  <div className="text-3xl font-extrabold text-primary">{num(ocResumen.anuladas.length)}</div>
                  <Delta actual={ocResumen.anuladas.length} previo={ocResumen.previo?.anuladas.length ?? null} neutro />
                </div>
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">% anuladas</div>
                  <div className="text-3xl font-extrabold text-primary">
                    {ocResumen.creadas ? `${num((ocResumen.anuladas.length / ocResumen.creadas) * 100, 1)}%` : "—"}
                  </div>
                </div>
              </div>
              <div>
                <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Motivos de anulación</div>
                {ocResumen.anuladas.length === 0 ? (
                  <p className="text-xs text-muted-foreground">Sin anulaciones en este período.</p>
                ) : (
                  <ul className="space-y-1 text-xs">
                    {ocResumen.motivos.map(([motivo, n]) => (
                      <li key={motivo} className="flex items-start justify-between gap-3">
                        <span className="text-card-foreground">{motivo}</span>
                        <span className="font-bold tabular-nums">{n}</span>
                      </li>
                    ))}
                    {ocResumen.sinMotivo > 0 && (
                      <li className="flex items-start justify-between gap-3 text-muted-foreground">
                        <span title="Anuladas directo en Defontana o antes de que existiera el registro de motivos.">Sin motivo registrado</span>
                        <span className="font-bold tabular-nums">{ocResumen.sinMotivo}</span>
                      </li>
                    )}
                  </ul>
                )}
              </div>
            </div>
            <div className="max-h-72 overflow-auto rounded-lg border border-border">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-muted/80 text-left text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">OC</th>
                    <th className="px-3 py-2">Fecha</th>
                    <th className="px-3 py-2">Proveedor</th>
                    <th className="px-3 py-2 text-right">Total</th>
                    <th className="px-3 py-2">Motivo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {ocResumen.anuladas.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3 py-4 text-center text-muted-foreground">Sin OC anuladas.</td>
                    </tr>
                  ) : (
                    ocResumen.anuladas.map((o) => (
                      <tr key={o.numero}>
                        <td className="px-3 py-2 font-semibold tabular-nums">{o.numero}</td>
                        <td className="px-3 py-2 tabular-nums">{o.fecha.split("-").reverse().join("-")}</td>
                        <td className="px-3 py-2">{o.proveedor || "—"}</td>
                        <td className="px-3 py-2 text-right tabular-nums">${num(o.total)}</td>
                        <td className="px-3 py-2">
                          {o.motivo ? (
                            <>
                              {o.motivo}
                              {o.por && <span className="block text-[11px] text-muted-foreground">{o.por}</span>}
                            </>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Seccion>

      {/* Rankings */}
      <Seccion
        titulo="Rankings"
        nota="Ordenado por pedidos del período. Clic en un nombre para filtrar todo el tablero; en un número, para ver los pedidos."
        accion={
          <div className="inline-flex rounded-xl bg-muted p-1" role="tablist" aria-label="Agrupar por">
            {(
              [
                ["area", "Área"],
                ["centro", "Centro"],
                ["solicitante", "Solicitante"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={dim === k}
                onClick={() => setDim(k)}
                className={`rounded-lg px-3 py-1 text-xs font-bold transition-all ${
                  dim === k ? "bg-card text-primary shadow-sm" : "text-muted-foreground hover:text-primary"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        }
      >
        <TablaRanking filas={rankings[dim]} filtrable onFiltrar={filtrarPor} onAbrir={setDetalle} />
      </Seccion>

      <details className={`${cardClass} group px-5 py-3`}>
        <summary className="cursor-pointer text-sm font-extrabold text-primary">Cómo leer estos números</summary>
        <ul className="mt-3 list-disc space-y-1.5 pl-4 text-xs text-muted-foreground">
          <li>Los tiempos y porcentajes «a tiempo» solo consideran pedidos con todas sus líneas ya recibidas y fecha de entrega pedida; <b>n</b> indica cuántos.</li>
          <li>El pedido cuenta en el mes en que se registró, aunque se haya recibido después.</li>
          <li>La fecha de llegada a bodega y la de entrega al solicitante se autocompletan con el día en que se registran en el panel: si se anotan tarde, el tiempo se ve mayor o menor al real.</li>
          <li>Los pedidos anulados no entran en tiempos ni porcentajes.</li>
          <li>Con menos de {MIN_MUESTRA} pedidos medidos, un solo pedido mueve el porcentaje varios puntos.</li>
          <li>Las variaciones (▲▼) comparan contra el período anterior; en verde si mejoran, en rojo si empeoran, en gris si son volúmenes o la muestra es chica. «pp» = puntos porcentuales.</li>
          <li>Los filtros de área, centro, solicitante y urgentes aplican a todo el tablero, incluida la foto de pendientes y la tendencia mensual.</li>
        </ul>
      </details>

      {detalle && <PanelDetalle detalle={detalle} onCerrar={cerrar} />}
    </div>
  );
}
