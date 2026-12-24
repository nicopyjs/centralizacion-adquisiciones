"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/** Gráficos SVG propios (sin librería): livianos, con tooltip y a ancho del contenedor. */

export type Tone = "accent" | "success" | "warning" | "destructive" | "slate" | "brand";

export const TONE_FILL: Record<Tone, string> = {
  accent: "fill-accent",
  success: "fill-success",
  warning: "fill-warning",
  destructive: "fill-destructive",
  slate: "fill-secondary",
  brand: "fill-brand",
};
export const TONE_STROKE: Record<Tone, string> = {
  accent: "stroke-accent",
  success: "stroke-success",
  warning: "stroke-warning",
  destructive: "stroke-destructive",
  slate: "stroke-secondary",
  brand: "stroke-brand",
};
export const TONE_BG: Record<Tone, string> = {
  accent: "bg-accent",
  success: "bg-success",
  warning: "bg-warning",
  destructive: "bg-destructive",
  slate: "bg-secondary",
  brand: "bg-brand",
};

export function useAncho() {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver((e) => setW(Math.round(e[0].contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

const num = (n: number, dec = 0) =>
  n.toLocaleString("es-CL", { minimumFractionDigits: 0, maximumFractionDigits: dec });

/** Línea mínima para una tarjeta: la tendencia de los últimos períodos. */
export function Sparkline({ valores, tone = "accent" }: { valores: (number | null)[]; tone?: Tone }) {
  const pts = valores
    .map((v, i) => ({ v, i }))
    .filter((p): p is { v: number; i: number } => p.v !== null);
  if (pts.length < 2) return null;
  const W = 96;
  const H = 30;
  const pad = 3;
  const lo = Math.min(...pts.map((p) => p.v));
  const hi = Math.max(...pts.map((p) => p.v));
  const span = hi - lo || 1;
  const x = (i: number) => pad + (i / (valores.length - 1)) * (W - 2 * pad);
  const y = (v: number) => H - pad - ((v - lo) / span) * (H - 2 * pad);
  const d = pts.map((p, k) => `${k ? "L" : "M"}${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
  const area = `${d} L${x(pts[pts.length - 1].i).toFixed(1)},${H} L${x(pts[0].i).toFixed(1)},${H} Z`;
  const last = pts[pts.length - 1];
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden className="shrink-0 overflow-visible">
      <path d={area} className={`${TONE_FILL[tone]} opacity-10`} />
      <path
        d={d}
        fill="none"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={TONE_STROKE[tone]}
      />
      <circle cx={x(last.i)} cy={y(last.v)} r={3} className={`${TONE_FILL[tone]} stroke-white`} strokeWidth={1.5} />
    </svg>
  );
}

function Tooltip({ x, y, w, children }: { x: number; y: number; w: number; children: ReactNode }) {
  const ancho = 188;
  const left = Math.min(Math.max(x - ancho / 2, 4), Math.max(4, w - ancho - 4));
  return (
    <div
      className="pointer-events-none absolute z-10 rounded-lg border border-border bg-primary px-3 py-2 text-xs text-white shadow-xl"
      style={{ left, top: Math.max(0, y - 8), width: ancho, transform: "translateY(-100%)" }}
    >
      {children}
    </div>
  );
}

function ticks(max: number, n = 4): number[] {
  return Array.from({ length: n + 1 }, (_, i) => (max / n) * i);
}

/** Barras de pedidos por mes + línea de % a tiempo (eje derecho). */
export type PuntoCombo = { mes: string; creados: number; pct: number | null; mediana: number | null };

export function ComboMensual({ datos }: { datos: PuntoCombo[] }) {
  const [ref, w] = useAncho();
  const [hover, setHover] = useState<number | null>(null);
  const H = 270;
  const m = { l: 34, r: 40, t: 14, b: 30 };
  const n = datos.length;
  const iw = Math.max(0, w - m.l - m.r);
  const ih = H - m.t - m.b;
  const maxC = Math.max(4, Math.ceil(Math.max(1, ...datos.map((d) => d.creados)) / 4) * 4);
  const band = n ? iw / n : 0;
  const barW = Math.min(46, band * 0.58);
  const cx = (i: number) => m.l + band * i + band / 2;
  const yC = (v: number) => m.t + ih - (v / maxC) * ih;
  const yP = (v: number) => m.t + ih - (v / 100) * ih;

  let linea = "";
  datos.forEach((d, i) => {
    if (d.pct === null) return;
    const prev = i > 0 && datos[i - 1].pct !== null;
    linea += `${prev ? "L" : "M"}${cx(i).toFixed(1)},${yP(d.pct).toFixed(1)} `;
  });

  const etiqueta = (mes: string, largo = false) => {
    const [yy, mm] = mes.split("-").map(Number);
    return new Date(yy, mm - 1, 1).toLocaleDateString(
      "es-CL",
      largo ? { month: "long", year: "numeric" } : { month: "short", year: "2-digit" }
    );
  };

  return (
    <div ref={ref} className="relative w-full" style={{ height: H }}>
      {w > 0 && n > 0 && (
        <>
          <svg width={w} height={H} role="img" aria-label="Pedidos por mes y porcentaje a tiempo">
            {ticks(maxC).map((t, i) => (
              <g key={i}>
                <line x1={m.l} x2={w - m.r} y1={yC(t)} y2={yC(t)} className="stroke-border" strokeDasharray={i ? "3 4" : ""} />
                <text x={m.l - 6} y={yC(t) + 3.5} textAnchor="end" className="fill-muted-foreground text-[10px]">
                  {num(t)}
                </text>
                <text x={w - m.r + 6} y={yC(t) + 3.5} className="fill-muted-foreground text-[10px]">
                  {Math.round((i / 4) * 100)}%
                </text>
              </g>
            ))}
            {datos.map((d, i) => {
              const alto = ih - (yC(d.creados) - m.t);
              const ultimo = i === n - 1;
              return (
                <rect
                  key={d.mes}
                  x={cx(i) - barW / 2}
                  y={yC(d.creados)}
                  width={barW}
                  height={Math.max(0, alto)}
                  rx={4}
                  className={`${ultimo ? "fill-brand" : "fill-accent/25"} transition-opacity ${hover !== null && hover !== i ? "opacity-50" : ""}`}
                />
              );
            })}
            {linea && (
              <path d={linea} fill="none" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" className="stroke-primary" />
            )}
            {datos.map(
              (d, i) =>
                d.pct !== null && (
                  <circle
                    key={d.mes}
                    cx={cx(i)}
                    cy={yP(d.pct)}
                    r={hover === i ? 5.5 : 4}
                    strokeWidth={2}
                    className="fill-white stroke-primary transition-all"
                  />
                )
            )}
            {datos.map((d, i) => (
              <text
                key={d.mes}
                x={cx(i)}
                y={H - 10}
                textAnchor="middle"
                className={`text-[11px] ${i === n - 1 ? "fill-primary font-bold" : "fill-muted-foreground"}`}
              >
                {etiqueta(d.mes)}
              </text>
            ))}
            <rect
              x={m.l}
              y={0}
              width={iw}
              height={H}
              fill="transparent"
              onMouseMove={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setHover(Math.min(n - 1, Math.max(0, Math.floor((e.clientX - r.left) / band))));
              }}
              onMouseLeave={() => setHover(null)}
            />
          </svg>
          {hover !== null && (
            <Tooltip x={cx(hover)} y={Math.min(yC(datos[hover].creados), datos[hover].pct !== null ? yP(datos[hover].pct!) : H)} w={w}>
              <div className="mb-1 font-bold capitalize">{etiqueta(datos[hover].mes, true)}</div>
              <div className="flex justify-between gap-3">
                <span className="text-white/70">Pedidos</span>
                <b>{num(datos[hover].creados)}</b>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-white/70">A tiempo en bodega</span>
                <b>{datos[hover].pct === null ? "—" : `${num(datos[hover].pct!)}%`}</b>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-white/70">Mediana a bodega</span>
                <b>{datos[hover].mediana === null ? "—" : `${num(datos[hover].mediana!, 1)} d`}</b>
              </div>
            </Tooltip>
          )}
        </>
      )}
    </div>
  );
}

/** Volumen de pedidos por día/semana/mes, con los urgentes apilados. */
export type PuntoVolumen = { etiqueta: string; titulo: string; n: number; urg: number };

export function VolumenChart({ datos, altura = 210 }: { datos: PuntoVolumen[]; altura?: number }) {
  const [ref, w] = useAncho();
  const [hover, setHover] = useState<number | null>(null);
  const H = altura;
  const m = { l: 30, r: 8, t: 10, b: 26 };
  const n = datos.length;
  const iw = Math.max(0, w - m.l - m.r);
  const ih = H - m.t - m.b;
  const maxV = Math.max(4, Math.ceil(Math.max(1, ...datos.map((d) => d.n)) / 4) * 4);
  const band = n ? iw / n : 0;
  const barW = Math.max(2, Math.min(34, band * 0.72));
  const cx = (i: number) => m.l + band * i + band / 2;
  const yV = (v: number) => m.t + ih - (v / maxV) * ih;
  const paso = Math.max(1, Math.ceil(54 / Math.max(band, 1)));
  const promedio = n ? datos.reduce((s, d) => s + d.n, 0) / n : 0;

  return (
    <div ref={ref} className="relative w-full" style={{ height: H }}>
      {w > 0 && n > 0 && (
        <>
          <svg width={w} height={H} role="img" aria-label="Pedidos creados en el tiempo">
            {ticks(maxV).map((t, i) => (
              <g key={i}>
                <line x1={m.l} x2={w - m.r} y1={yV(t)} y2={yV(t)} className="stroke-border" strokeDasharray={i ? "3 4" : ""} />
                <text x={m.l - 6} y={yV(t) + 3.5} textAnchor="end" className="fill-muted-foreground text-[10px]">
                  {num(t)}
                </text>
              </g>
            ))}
            {datos.map((d, i) => {
              const sinUrg = d.n - d.urg;
              const x = cx(i) - barW / 2;
              const dim = hover !== null && hover !== i ? "opacity-45" : "";
              return (
                <g key={i} className={`transition-opacity ${dim}`}>
                  <rect x={x} y={yV(sinUrg)} width={barW} height={Math.max(0, m.t + ih - yV(sinUrg))} rx={Math.min(3, barW / 2)} className="fill-accent" />
                  {d.urg > 0 && (
                    <rect x={x} y={yV(d.n)} width={barW} height={Math.max(0, yV(sinUrg) - yV(d.n))} rx={Math.min(3, barW / 2)} className="fill-brand" />
                  )}
                </g>
              );
            })}
            {promedio > 0 && (
              <g>
                <line x1={m.l} x2={w - m.r} y1={yV(promedio)} y2={yV(promedio)} className="stroke-primary/60" strokeDasharray="5 4" />
              </g>
            )}
            {datos.map(
              (d, i) =>
                i % paso === 0 && (
                  <text key={i} x={cx(i)} y={H - 8} textAnchor="middle" className="fill-muted-foreground text-[10px]">
                    {d.etiqueta}
                  </text>
                )
            )}
            <rect
              x={m.l}
              y={0}
              width={iw}
              height={H}
              fill="transparent"
              onMouseMove={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setHover(Math.min(n - 1, Math.max(0, Math.floor((e.clientX - r.left) / band))));
              }}
              onMouseLeave={() => setHover(null)}
            />
          </svg>
          {hover !== null && (
            <Tooltip x={cx(hover)} y={yV(datos[hover].n)} w={w}>
              <div className="mb-1 font-bold">{datos[hover].titulo}</div>
              <div className="flex justify-between gap-3">
                <span className="text-white/70">Pedidos</span>
                <b>{num(datos[hover].n)}</b>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-white/70">Urgentes</span>
                <b>{num(datos[hover].urg)}</b>
              </div>
            </Tooltip>
          )}
        </>
      )}
    </div>
  );
}

/** Dona con leyenda clicable. */
export type SegmentoDona = { clave: string; label: string; n: number; tone: Tone };

export function Dona({
  segmentos,
  titulo,
  onElegir,
}: {
  segmentos: SegmentoDona[];
  titulo: string;
  onElegir?: (clave: string) => void;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const total = segmentos.reduce((s, x) => s + x.n, 0);
  const GAP = total > 0 && segmentos.filter((s) => s.n > 0).length > 1 ? 0.6 : 0;
  let acum = 0;
  const activo = segmentos.find((s) => s.clave === hover);
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center xl:flex-col 2xl:flex-row">
      <div className="relative h-40 w-40 shrink-0">
        <svg viewBox="0 0 36 36" className="h-full w-full -rotate-90" role="img" aria-label={titulo}>
          <circle cx="18" cy="18" r="15.9155" fill="none" strokeWidth={5} className="stroke-muted" />
          {total > 0 &&
            segmentos.map((s) => {
              if (s.n === 0) return null;
              const pct = (s.n / total) * 100;
              const ini = acum;
              acum += pct;
              return (
                <circle
                  key={s.clave}
                  cx="18"
                  cy="18"
                  r="15.9155"
                  fill="none"
                  strokeWidth={hover === s.clave ? 6.4 : 5}
                  strokeDasharray={`${Math.max(0, pct - GAP)} ${100 - Math.max(0, pct - GAP)}`}
                  strokeDashoffset={-ini}
                  className={`${TONE_STROKE[s.tone]} cursor-pointer transition-all ${hover && hover !== s.clave ? "opacity-35" : ""}`}
                  onMouseEnter={() => setHover(s.clave)}
                  onMouseLeave={() => setHover(null)}
                  onClick={() => onElegir?.(s.clave)}
                />
              );
            })}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-2xl font-extrabold leading-none text-primary">{num(activo ? activo.n : total)}</span>
          <span className="mt-1 max-w-[90px] text-[11px] leading-tight text-muted-foreground">
            {activo ? `${activo.label} · ${total ? num((100 * activo.n) / total) : 0}%` : "pedidos"}
          </span>
        </div>
      </div>
      <ul className="w-full min-w-0 flex-1 space-y-1">
        {segmentos.map((s) => (
          <li key={s.clave}>
            <button
              type="button"
              disabled={s.n === 0 || !onElegir}
              onClick={() => onElegir?.(s.clave)}
              onMouseEnter={() => setHover(s.clave)}
              onMouseLeave={() => setHover(null)}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors enabled:cursor-pointer enabled:hover:bg-muted"
            >
              <span aria-hidden className={`h-2.5 w-2.5 shrink-0 rounded-full ${TONE_BG[s.tone]}`} />
              <span className="flex-1 truncate text-card-foreground">{s.label}</span>
              <span className="font-bold tabular-nums text-primary">{num(s.n)}</span>
              <span className="w-9 text-right tabular-nums text-muted-foreground">
                {total ? `${num((100 * s.n) / total)}%` : "—"}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
