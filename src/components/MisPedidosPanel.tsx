"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import ChatPedido, { InsigniaChat, useChatNoLeidos } from "@/components/ChatPedido";
import CorreoFaltante from "@/components/CorreoFaltante";
import ReportarCorreo from "@/components/ReportarCorreo";
import { fechaEntregaAYMD } from "@/lib/fechas";

type PedidoItem = {
  categoria: string;
  codigo: string;
  nombre: string;
  unidad: string;
  cantidad: number;
  cantidadRecibida: number | null;
  recepcionadoPor: string;
  fechaRecepcionBodega: string;
  fechaEntregaSolicitante: string;
  comentarioArticulo: string;
  /** Artículo anulado por Adquisiciones (no cuenta en el avance del pedido). */
  anulado?: boolean;
  motivoAnulacion?: string;
  /** N° de la OC de Defontana asociada al artículo ("" si no tiene). */
  ocAsociada?: string;
};

type Pedido = {
  pedidoId: string;
  fecha: string;
  solicitante: string;
  area: string;
  centroNegocio: string;
  centroCodigo: string;
  fechaEntrega: string;
  clasificador1: string;
  clasificador2: string;
  despacho: string;
  comentario: string;
  urgente: boolean;
  estadoManual?: "" | "cerrado" | "anulado";
  motivoEstado?: string;
  etiquetas: string[];
  /** El correo de solicitud no salió: se ofrece enviarlo. */
  sinCorreo?: boolean;
  items: PedidoItem[];
};

type Estado = "pendiente" | "parcial" | "completo" | "cerrado" | "anulado";
type Orden = "recientes" | "antiguos" | "entrega" | "urgentes";

const ESTADOS: Record<Estado, { label: string; chip: string }> = {
  pendiente: { label: "Pendiente", chip: "bg-warning-surface text-warning" },
  parcial: { label: "Parcial", chip: "bg-accent/10 text-accent" },
  completo: { label: "Completo", chip: "bg-success-surface text-success" },
  cerrado: { label: "Cerrado", chip: "bg-muted text-secondary" },
  anulado: { label: "Anulado", chip: "bg-destructive/10 text-destructive" },
};

const POR_PAGINA = 40;

/** Lo que el supervisor tiene que revisar: la vista con la que se abre el panel. */
const ESTADOS_POR_ATENDER: Estado[] = ["pendiente", "parcial"];

const TABS_ESTADO: { id: Estado; label: string; tono: string; barra: string }[] = [
  { id: "pendiente", label: "Pendientes", tono: "text-warning", barra: "border-t-warning" },
  { id: "parcial", label: "Parciales", tono: "text-accent", barra: "border-t-accent" },
  { id: "completo", label: "Completos", tono: "text-success", barra: "border-t-success" },
  { id: "cerrado", label: "Cerrados", tono: "text-secondary", barra: "border-t-secondary" },
  { id: "anulado", label: "Anulados", tono: "text-secondary", barra: "border-t-secondary" },
];

/** Franja de color a la izquierda de cada fila: de un vistazo, qué pide atención. */
const FRANJA: Record<Estado, string> = {
  pendiente: "border-l-warning",
  parcial: "border-l-accent",
  completo: "border-l-success",
  cerrado: "border-l-secondary/50",
  anulado: "border-l-destructive/40",
};
const BARRA_AVANCE: Record<Estado, string> = {
  pendiente: "bg-warning",
  parcial: "bg-accent",
  completo: "bg-success",
  cerrado: "bg-secondary/60",
  anulado: "bg-destructive/50",
};

function difDias(desde: string, hasta: string): number {
  return Math.round(
    (new Date(`${hasta}T00:00:00`).getTime() - new Date(`${desde}T00:00:00`).getTime()) / 864e5
  );
}

/** «En 13 días» / «Atrasado 3 días» para la entrega pedida de un pedido abierto. */
function relativoEntrega(p: Pedido, e: Estado, hoy: string): { texto: string; clase: string } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.fechaEntrega)) return null;
  if (e !== "pendiente" && e !== "parcial") return null;
  const d = difDias(hoy, p.fechaEntrega);
  const plural = (n: number) => `${n} ${n === 1 ? "día" : "días"}`;
  if (d < 0) return { texto: `Atrasado ${plural(-d)}`, clase: "text-destructive font-bold" };
  if (d === 0) return { texto: "Entrega hoy", clase: "text-warning font-bold" };
  if (d <= 3) return { texto: `Entrega en ${plural(d)}`, clase: "text-warning font-semibold" };
  return { texto: `Entrega en ${plural(d)}`, clase: "text-muted-foreground" };
}

function sumaDias(ymd: string, dias: number): string {
  const d = new Date(`${ymd}T00:00:00`);
  d.setDate(d.getDate() + dias);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const fieldClass =
  "h-10 w-full rounded-lg border border-border bg-card px-3 text-sm text-card-foreground shadow-sm outline-none transition-colors focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/40";
const labelClass =
  "mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground";

function estadoLinea(it: PedidoItem): Estado {
  if (it.anulado) return "anulado";
  if (it.cantidadRecibida === null) return "pendiente";
  return it.cantidadRecibida >= it.cantidad ? "completo" : "parcial";
}

function estadoPedido(todos: PedidoItem[]): Estado {
  const items = todos.filter((it) => !it.anulado);
  if (items.length === 0 || items.every((it) => it.cantidadRecibida === null))
    return "pendiente";
  return items.every((it) => estadoLinea(it) === "completo")
    ? "completo"
    : "parcial";
}

function estadoDe(p: Pedido): Estado {
  return p.estadoManual || estadoPedido(p.items);
}

/**
 * Urgente que sigue esperando mercadería (pendiente o parcial): es lo que
 * cuenta y filtra la tarjeta «Urgentes». Un pedido completo, cerrado o anulado
 * ya no cuenta ahí.
 */
function esUrgenteAbierto(p: Pedido): boolean {
  const e = estadoDe(p);
  return p.urgente && (e === "pendiente" || e === "parcial");
}

/**
 * La etiqueta «Urgente» de la fila se ve también en los completos (para saber
 * cuáles lo eran al filtrar por «Completos»); solo se oculta en cerrados y
 * anulados.
 */
function muestraEtiquetaUrgente(p: Pedido): boolean {
  const e = estadoDe(p);
  return p.urgente && e !== "cerrado" && e !== "anulado";
}

function hoyYMD(): string {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

function formatFecha(s: string): string {
  if (!s) return "—";
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00` : s);
  if (Number.isNaN(d.getTime())) return s;
  return d.toLocaleDateString("es-CL", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function normaliza(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

/** Pendiente o parcial con fecha de entrega solicitada ya vencida. */
function estaAtrasado(p: Pedido, hoy: string): boolean {
  const e = estadoDe(p);
  return (
    (e === "pendiente" || e === "parcial") &&
    /^\d{4}-\d{2}-\d{2}$/.test(p.fechaEntrega) &&
    p.fechaEntrega < hoy
  );
}

/** Clave de sessionStorage con la que se pasa un pedido a Enviar Pedido. */
const CLAVE_REPETIR = "repetirPedido";

const MAX_ETIQUETA = 30;

function Chip({
  texto,
  onClick,
  onQuitar,
  activo,
}: {
  texto: string;
  onClick?: () => void;
  onQuitar?: () => void;
  activo?: boolean;
}) {
  return (
    <span
      className={`inline-flex items-center overflow-hidden rounded-full border text-[11px] font-semibold ${
        activo
          ? "border-brand bg-brand/20 text-primary"
          : "border-border bg-muted text-secondary"
      }`}
    >
      <button
        type="button"
        onClick={onClick}
        disabled={!onClick}
        title={onClick ? "Filtrar por esta etiqueta" : undefined}
        className="px-2 py-0.5 enabled:hover:underline"
      >
        {texto}
      </button>
      {onQuitar && (
        <button
          type="button"
          onClick={onQuitar}
          aria-label={`Quitar etiqueta ${texto}`}
          className="px-1.5 py-0.5 text-muted-foreground hover:text-destructive"
        >
          ×
        </button>
      )}
    </span>
  );
}

function EditorEtiquetas({
  pedido,
  sugerencias,
  guardando,
  onAplicar,
}: {
  pedido: Pedido;
  sugerencias: string[];
  guardando: boolean;
  onAplicar: (agregar: string[], quitar: string[]) => Promise<boolean>;
}) {
  const [texto, setTexto] = useState("");
  const listaId = `etiquetas-${pedido.pedidoId}`;

  async function agregar() {
    const t = texto.trim().replace(/\s+/g, " ").slice(0, MAX_ETIQUETA);
    if (!t) return;
    if (await onAplicar([t], [])) setTexto("");
  }

  return (
    <div className="mt-3">
      <span className={labelClass}>Etiquetas</span>
      <div className="flex flex-wrap items-center gap-1.5">
        {pedido.etiquetas.map((t) => (
          <Chip
            key={t}
            texto={t}
            onQuitar={guardando ? undefined : () => void onAplicar([], [t])}
          />
        ))}
        <input
          type="text"
          list={listaId}
          value={texto}
          maxLength={MAX_ETIQUETA}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void agregar();
            }
          }}
          placeholder="Nueva etiqueta…"
          className="h-8 w-40 rounded-lg border border-border bg-card px-2 text-xs text-card-foreground outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/40"
        />
        <datalist id={listaId}>
          {sugerencias
            .filter((t) => !pedido.etiquetas.includes(t))
            .map((t) => (
              <option key={t} value={t} />
            ))}
        </datalist>
        <button
          type="button"
          onClick={() => void agregar()}
          disabled={guardando || !texto.trim()}
          className="inline-flex h-8 items-center rounded-lg border border-border bg-card px-2.5 text-xs font-semibold text-primary shadow-sm hover:bg-muted disabled:opacity-40"
        >
          Agregar
        </button>
      </div>
    </div>
  );
}

/** Lo que el servidor entrega de una OC a un solicitante. */
type InfoOC = {
  proveedor: string;
  estado: string;
  fecha: string;
  facturas: number;
  inventario: Record<string, number>;
  lineas: Record<string, { pedida: number; recibida: number; precio?: number; precioVaria?: boolean }>;
};

const clp = (n: number) => `$${Math.round(n).toLocaleString("es-CL")}`;

/** Precio en la OC de un artículo del pedido; null si no hay OC, precio o está anulado. */
function precioDe(it: PedidoItem, ocs: Record<string, InfoOC | null>) {
  if (it.anulado || !it.ocAsociada) return null;
  const l = ocs[it.ocAsociada]?.lineas[it.codigo];
  if (!l?.precio) return null;
  // Si la OC compró menos que lo pedido, el total es por lo que trae la OC.
  const cantidad = Math.min(it.cantidad, l.pedida);
  return { unitario: l.precio, total: l.precio * cantidad, cantidad, varia: l.precioVaria === true };
}

/** Texto del solicitante con los enlaces acortados al nombre del sitio. */
function ConEnlaces({ texto }: { texto: string }) {
  return (
    <>
      {texto.split(/(https?:\/\/\S+)/g).map((parte, i) => {
        if (i % 2 === 0) return parte;
        let sitio = "enlace";
        try {
          sitio = new URL(parte).hostname.replace(/^www\./, "");
        } catch {
          // URL mal escrita: queda como «enlace»
        }
        return (
          <a
            key={i}
            href={parte}
            target="_blank"
            rel="noopener noreferrer"
            title={parte}
            className="font-semibold text-accent hover:underline"
          >
            {sitio} ↗
          </a>
        );
      })}
    </>
  );
}

function bordeEstadoOC(estado?: string): string {
  switch (estado) {
    case "Completamente Recepcionado":
      return "border-l-[#15803d]";
    case "Parcialmente Recepcionado":
      return "border-l-[#c2410c]";
    case "Aprobado":
      return "border-l-[#1d4ed8]";
    case "Ingresado":
      return "border-l-[#a16207]";
    case "Anulado":
      return "border-l-[#b91c1c]";
    default:
      return "border-l-[#71717a]";
  }
}

/**
 * Franja de la OC de un artículo, de solo lectura: proveedor, estado, cuánto de ese
 * artículo llegó según la OC y si hay factura, parte de entrada (PE_CD / PE).
 */
function FranjaOC({ it, info }: { it: PedidoItem; info: InfoOC | null | undefined }) {
  const chip = "rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1";
  const si = "bg-card text-emerald-800 ring-emerald-600/50";
  const no = "text-muted-foreground ring-border";
  const l = info?.lineas[it.codigo];
  const llegada =
    l && l.pedida > 0
      ? { ...l, estado: l.recibida >= l.pedida ? "completo" : l.recibida > 0 ? "parcial" : "falta" }
      : null;
  const n = (x: number) => x.toLocaleString("es-CL");
  return (
    <p
      className={`mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border-l-4 bg-muted/60 px-3 py-1.5 text-xs text-muted-foreground ${bordeEstadoOC(
        llegada?.estado === "completo" ? "Completamente Recepcionado" : info?.estado
      )}`}
    >
      <span className="font-bold text-primary">
        OC {it.ocAsociada}
        {info === undefined ? " · consultando…" : info === null ? " · no disponible" : ""}
      </span>
      {info && (
        <>
          <span className="font-semibold text-card-foreground">{info.proveedor || "—"}</span>
          <span>
            {info.estado}
            {info.fecha && ` · ${info.fecha.split("-").reverse().join("-")}`}
          </span>
          <span className="flex flex-wrap items-center gap-1.5 sm:ml-auto">
            {llegada && (
              <span
                className={`${chip} ${
                  llegada.estado === "completo"
                    ? "bg-card text-emerald-800 ring-emerald-600/50"
                    : "bg-card text-amber-800 ring-amber-600/50"
                }`}
              >
                {llegada.estado === "completo"
                  ? `✓ Llegó ${n(llegada.recibida)} de ${n(llegada.pedida)}`
                  : llegada.estado === "parcial"
                    ? `Llegó ${n(llegada.recibida)} de ${n(llegada.pedida)}`
                    : `Por llegar · 0 de ${n(llegada.pedida)}`}
              </span>
            )}
            <span className={`${chip} ${info.facturas > 0 ? si : no}`}>
              {info.facturas > 0 ? `✓ ${info.facturas} factura${info.facturas > 1 ? "s" : ""}` : "Sin factura"}
            </span>
            <span className={`${chip} ${(info.inventario.PE_CD ?? 0) > 0 ? si : no}`}>
              {(info.inventario.PE_CD ?? 0) > 0 ? `✓ ${info.inventario.PE_CD} PE_CD` : "Sin PE_CD"}
            </span>
            {(info.inventario.PE ?? 0) > 0 && <span className={`${chip} ${si}`}>✓ {info.inventario.PE} PE</span>}
          </span>
        </>
      )}
    </p>
  );
}

const COLUMNAS = "md:grid-cols-[minmax(0,1fr)_110px_110px_130px_130px]";

/** Artículos del pedido: en el teléfono son tarjetas y en pantalla ancha, filas. */
function Articulos({ items, ocs }: { items: PedidoItem[]; ocs: Record<string, InfoOC | null> }) {
  const vigentes = items.filter((it) => !it.anulado);
  const precios = vigentes.map((it) => precioDe(it, ocs)).filter((p) => p !== null);
  const total = precios.reduce((a, p) => a + p.total, 0);
  const rotulo = "text-[11px] font-semibold uppercase tracking-wide text-muted-foreground";
  return (
    <section className="mt-4 overflow-hidden rounded-lg border border-border">
      <div className={`hidden gap-x-3 bg-muted/60 px-3 py-2 md:grid ${COLUMNAS} ${rotulo}`}>
        <span>Artículo</span>
        <span className="text-right">Cantidad</span>
        <span>Estado</span>
        <span className="text-right">Precio unit. neto</span>
        <span className="text-right">Total neto</span>
      </div>
      <ul className="divide-y divide-border">
        {items.map((it, i) => {
          const e = ESTADOS[estadoLinea(it)];
          const p = precioDe(it, ocs);
          const sinPrecio = it.ocAsociada && ocs[it.ocAsociada] === undefined && !it.anulado ? "…" : "—";
          const recepcion = [
            it.cantidadRecibida !== null &&
              `Recibido ${it.cantidadRecibida.toLocaleString("es-CL")} ${it.unidad}`,
            it.recepcionadoPor && `por ${it.recepcionadoPor}`,
            it.fechaRecepcionBodega && `en bodega el ${formatFecha(it.fechaRecepcionBodega)}`,
            it.fechaEntregaSolicitante && `· entregado el ${formatFecha(it.fechaEntregaSolicitante)}`,
          ]
            .filter(Boolean)
            .join(" ");
          return (
            <li key={i} className="px-3 py-3 text-sm">
              <div className={`grid grid-cols-2 items-start gap-x-3 gap-y-2 ${COLUMNAS}`}>
                <div className="col-span-2 min-w-0 md:col-span-1">
                  <p className={`font-semibold text-card-foreground ${it.anulado ? "line-through opacity-60" : ""}`}>
                    {it.nombre}
                  </p>
                  {it.anulado && it.motivoAnulacion && (
                    <p className="text-xs text-destructive">Motivo: {it.motivoAnulacion}</p>
                  )}
                  {it.comentarioArticulo && (
                    <p className="mt-0.5 break-words text-xs text-muted-foreground">
                      <ConEnlaces texto={it.comentarioArticulo} />
                    </p>
                  )}
                  {recepcion && <p className="mt-0.5 text-xs text-muted-foreground">{recepcion}</p>}
                </div>
                <p className="tabular-nums md:text-right">
                  <span className={`block md:hidden ${rotulo}`}>Cantidad</span>
                  {it.cantidad.toLocaleString("es-CL")} {it.unidad}
                </p>
                <p>
                  <span className={`block md:hidden ${rotulo}`}>Estado</span>
                  <span className={`rounded-full px-2 py-px text-[11px] font-semibold ${e.chip}`}>{e.label}</span>
                </p>
                <p className="tabular-nums md:text-right">
                  <span className={`block md:hidden ${rotulo}`}>Precio unit. neto</span>
                  {p ? clp(p.unitario) : <span className="text-muted-foreground">{sinPrecio}</span>}
                  {p?.varia && <span className="block text-[11px] text-muted-foreground">promedio</span>}
                </p>
                <p className="font-bold tabular-nums text-primary md:text-right">
                  <span className={`block md:hidden ${rotulo}`}>Total neto</span>
                  {p ? clp(p.total) : <span className="font-normal text-muted-foreground">{sinPrecio}</span>}
                  {p && p.cantidad !== it.cantidad && (
                    <span className="block text-[11px] font-normal text-muted-foreground">
                      por {p.cantidad.toLocaleString("es-CL")} en la OC
                    </span>
                  )}
                </p>
              </div>
              {it.ocAsociada && <FranjaOC it={it} info={ocs[it.ocAsociada]} />}
            </li>
          );
        })}
      </ul>
      {precios.length > 0 && (
        <div className="flex flex-wrap items-baseline justify-end gap-x-3 gap-y-1 border-t border-border bg-muted/60 px-3 py-2.5">
          <span className="text-xs text-muted-foreground">
            {precios.length === vigentes.length
              ? "Todos los artículos con precio"
              : `${precios.length} de ${vigentes.length} artículos con precio (el resto aún sin OC o sin monto)`}
          </span>
          <span className={rotulo}>Total neto del pedido</span>
          <span className="text-lg font-extrabold tabular-nums text-primary">{clp(total)}</span>
        </div>
      )}
    </section>
  );
}

function Dato({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        {label}
      </dt>
      <dd className="mt-0.5 text-sm text-card-foreground">{children}</dd>
    </div>
  );
}

const maxFecha = (v: string[]) => v.reduce((a, b) => (b > a ? b : a), "");

/** Recorrido del pedido: pedido → OC → bodega → entregado, con los días entre cada paso. */
function LineaTiempo({ p, ocs }: { p: Pedido; ocs: Record<string, InfoOC | null> }) {
  const vig = p.items.filter((it) => !it.anulado);
  const total = vig.length;
  const fechaOC = (it: PedidoItem) => (it.ocAsociada ? (ocs[it.ocAsociada]?.fecha ?? "") : "");
  const conOC = vig.filter((it) => it.ocAsociada).length;
  const ocFechas = vig.map(fechaOC).filter(Boolean);
  const bod = vig.map((it) => it.fechaRecepcionBodega).filter(Boolean);
  const ent = vig.map((it) => it.fechaEntregaSolicitante).filter(Boolean);
  const cargandoOC = vig.some((it) => it.ocAsociada && ocs[it.ocAsociada] === undefined);
  const ymd = (s: string) => s.slice(0, 10);

  type Paso = { label: string; fecha: string | null; parcial?: string };
  const pasos: Paso[] = [
    { label: "Pedido", fecha: ymd(p.fecha) },
    {
      label: "OC emitida",
      fecha: total > 0 && conOC === total && ocFechas.length === total ? maxFecha(ocFechas) : null,
      parcial: cargandoOC ? "consultando…" : conOC > 0 ? `${conOC} de ${total} con OC` : undefined,
    },
    {
      label: "En bodega",
      fecha: total > 0 && bod.length === total ? maxFecha(bod) : null,
      parcial: bod.length > 0 ? `${bod.length} de ${total} artículos` : undefined,
    },
    {
      label: "Entregado",
      fecha: total > 0 && ent.length === total ? maxFecha(ent) : null,
      parcial: ent.length > 0 ? `${ent.length} de ${total} artículos` : undefined,
    },
  ];
  let ultima = ymd(p.fecha);
  return (
    <ol className="grid grid-cols-4 gap-1">
      {pasos.map((x, i) => {
        const hecho = !!x.fecha;
        const dd = hecho && i > 0 && /^\d{4}-\d{2}-\d{2}$/.test(x.fecha!) ? difDias(ultima, x.fecha!) : null;
        if (hecho) ultima = x.fecha!;
        return (
          <li key={x.label} className="relative text-center">
            {i > 0 && (
              <span
                aria-hidden
                className={`absolute right-1/2 top-3.5 h-0.5 w-full ${hecho ? "bg-success" : "bg-border"}`}
              />
            )}
            <span
              className={`relative mx-auto grid h-7 w-7 place-items-center rounded-full border-2 text-xs font-extrabold ${
                hecho
                  ? "border-success bg-success text-white"
                  : x.parcial
                    ? "border-accent bg-card text-accent"
                    : "border-border bg-card text-muted-foreground"
              }`}
            >
              {hecho ? "✓" : x.parcial ? "◐" : i + 1}
            </span>
            <span className="mt-1 block text-xs font-bold text-primary">{x.label}</span>
            <span className="block text-[11px] text-muted-foreground">
              {hecho ? formatFecha(x.fecha!) : (x.parcial ?? "pendiente")}
            </span>
            {dd !== null && dd >= 0 && (
              <span className="block text-[11px] font-semibold text-accent">
                +{dd} {dd === 1 ? "día" : "días"}
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** Detalle del pedido en un panel lateral; ↑ ↓ cambian de pedido y Esc lo cierra. */
function PanelPedido({
  p,
  posicion,
  onAnterior,
  onSiguiente,
  onCerrar,
  ocs,
  hoy,
  noLeidos,
  onActividad,
  sugerencias,
  guardandoEt,
  onAplicar,
  onRepetir,
}: {
  p: Pedido;
  posicion: { n: number; total: number } | null;
  onAnterior?: () => void;
  onSiguiente?: () => void;
  onCerrar: () => void;
  ocs: Record<string, InfoOC | null>;
  hoy: string;
  noLeidos: number;
  onActividad: () => void;
  sugerencias: string[];
  guardandoEt: boolean;
  onAplicar: (agregar: string[], quitar: string[]) => Promise<boolean>;
  onRepetir: () => void;
}) {
  const refCuerpo = useRef<HTMLDivElement>(null);
  const refNav = useRef({ onAnterior, onSiguiente, onCerrar });
  useEffect(() => {
    refNav.current = { onAnterior, onSiguiente, onCerrar };
  });

  useEffect(() => {
    const alTeclear = (ev: KeyboardEvent) => {
      const t = ev.target as HTMLElement | null;
      const escribiendo = !!t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
      if (ev.key === "Escape") refNav.current.onCerrar();
      else if (!escribiendo && ev.key === "ArrowDown") {
        ev.preventDefault();
        refNav.current.onSiguiente?.();
      } else if (!escribiendo && ev.key === "ArrowUp") {
        ev.preventDefault();
        refNav.current.onAnterior?.();
      }
    };
    window.addEventListener("keydown", alTeclear);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", alTeclear);
      document.body.style.overflow = overflow;
    };
  }, []);

  // Al cambiar de pedido, vuelve arriba.
  useEffect(() => {
    refCuerpo.current?.scrollTo({ top: 0 });
  }, [p.pedidoId]);

  const e = estadoDe(p);
  const estado = ESTADOS[e];
  const tarde = estaAtrasado(p, hoy);
  const rel = relativoEntrega(p, e, hoy);
  const vigentes = p.items.filter((it) => !it.anulado);
  const recibidos = p.items.filter((it) => estadoLinea(it) === "completo").length;
  const pct = vigentes.length ? Math.round((recibidos / vigentes.length) * 100) : 0;
  const navBtn =
    "grid h-8 w-8 place-items-center rounded-lg border border-border bg-card text-sm font-bold text-secondary hover:bg-muted disabled:opacity-30";

  return (
    <div className="fixed inset-0 z-[60] flex justify-end bg-primary/40 backdrop-blur-[1px]" onClick={onCerrar}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={`Pedido ${p.pedidoId}`}
        onClick={(ev) => ev.stopPropagation()}
        className={`flex h-full w-full max-w-3xl flex-col border-l-8 bg-background shadow-2xl ${
          tarde ? "border-l-destructive" : FRANJA[e]
        }`}
      >
        <header className="border-b border-border bg-card px-4 py-3 sm:px-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-extrabold tracking-tight text-primary">{p.pedidoId}</h2>
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${estado.chip}`}>{estado.label}</span>
                {muestraEtiquetaUrgente(p) && (
                  <span className="rounded-full bg-brand px-2 py-0.5 text-[11px] font-bold text-brand-foreground">⚡ Urgente</span>
                )}
                {tarde && (
                  <span className="rounded-full bg-destructive px-2 py-0.5 text-[11px] font-semibold text-destructive-foreground">Atrasado</span>
                )}
              </div>
              <p className="mt-0.5 truncate text-sm font-semibold text-card-foreground">
                {p.centroNegocio || p.centroCodigo || "—"}
              </p>
              <p className="text-xs text-muted-foreground">
                {p.solicitante || "—"}
                {rel && <span className={`ml-2 ${rel.clase}`}>· {rel.texto}</span>}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {posicion && (
                <span className="mr-1 hidden text-[11px] text-muted-foreground sm:inline">
                  {posicion.n} de {posicion.total}
                </span>
              )}
              <button type="button" onClick={onAnterior} disabled={!onAnterior} className={navBtn} title="Pedido anterior (↑)" aria-label="Pedido anterior">
                ↑
              </button>
              <button type="button" onClick={onSiguiente} disabled={!onSiguiente} className={navBtn} title="Pedido siguiente (↓)" aria-label="Pedido siguiente">
                ↓
              </button>
              <button type="button" onClick={onCerrar} className={navBtn} title="Cerrar (Esc)" aria-label="Cerrar">
                ✕
              </button>
            </div>
          </div>
          <div className="mt-3 flex items-center gap-2 text-xs font-semibold text-card-foreground">
            <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-muted">
              <span className={`block h-full rounded-full ${BARRA_AVANCE[e]}`} style={{ width: `${pct}%` }} />
            </span>
            <span className="tabular-nums">
              {recibidos} de {vigentes.length} artículos recibidos
            </span>
          </div>
        </header>

        <div ref={refCuerpo} className="flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5">
          <section className="rounded-xl border border-border bg-card p-4 shadow-sm">
            <LineaTiempo p={p} ocs={ocs} />
          </section>

          <dl className="grid gap-x-6 gap-y-3 rounded-xl border border-border bg-card p-4 shadow-sm sm:grid-cols-2">
            <Dato label="Pedido hecho">{formatFecha(p.fecha)}</Dato>
            <Dato label="Entrega solicitada">{formatFecha(p.fechaEntrega)}</Dato>
            <Dato label="Despacho">{p.despacho || "—"}</Dato>
            <Dato label="Comentario">{p.comentario || "—"}</Dato>
            {p.motivoEstado && <Dato label="Motivo del estado">{p.motivoEstado}</Dato>}
          </dl>

          {p.sinCorreo && <CorreoFaltante folio={p.pedidoId} />}

          <Articulos items={p.items} ocs={ocs} />

          <EditorEtiquetas pedido={p} sugerencias={sugerencias} guardando={guardandoEt} onAplicar={onAplicar} />

          <ChatPedido folio={p.pedidoId} rol="solicitante" sinLeer={noLeidos} onActividad={onActividad} />

          <div className="flex flex-wrap items-start gap-x-2 pb-4">
            <button
              type="button"
              onClick={onRepetir}
              title="Copia este pedido en Enviar Pedido para ajustarlo y enviarlo."
              className="mt-2 inline-flex h-9 items-center rounded-lg border border-border bg-card px-3 text-sm font-semibold text-primary shadow-sm transition-colors hover:bg-muted"
            >
              Repetir pedido
            </button>
            <ReportarCorreo folio={p.pedidoId} />
          </div>
        </div>
      </aside>
    </div>
  );
}

export default function MisPedidosPanel() {
  const router = useRouter();
  const [pedidos, setPedidos] = useState<Pedido[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  // Los estados se suman (pendiente O parcial); urgentes y atrasados restringen
  // (urgente Y atrasado). Sin ningún estado marcado se ven todos.
  const [estadosSel, setEstadosSel] = useState<Set<Estado>>(
    () => new Set(ESTADOS_POR_ATENDER)
  );
  const [soloUrgentes, setSoloUrgentes] = useState(false);
  const [soloAtrasados, setSoloAtrasados] = useState(false);
  const [filtrosAbiertos, setFiltrosAbiertos] = useState(false);
  const [busqueda, setBusqueda] = useState("");
  const [fSolicitante, setFSolicitante] = useState("");
  const [fCentro, setFCentro] = useState("");
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [fEtiqueta, setFEtiqueta] = useState("");
  const [seleccion, setSeleccion] = useState<Set<string>>(new Set());
  const [textoEtiqueta, setTextoEtiqueta] = useState("");
  const [guardandoEt, setGuardandoEt] = useState(false);
  const [errorEt, setErrorEt] = useState<string | null>(null);
  const [orden, setOrden] = useState<Orden>("recientes");
  const [visibles, setVisibles] = useState(POR_PAGINA);
  const [detalleId, setDetalleId] = useState<string | null>(null);
  const [noLeidos, refrescarNoLeidos] = useChatNoLeidos();
  // Estado de las OC de los pedidos abiertos (undefined = aún no se pide, null = no disponible).
  const [ocInfos, setOcInfos] = useState<Record<string, InfoOC | null>>({});
  const ocPedidas = useRef<Set<string>>(new Set());

  // La API ya devuelve solo los pedidos del área de la sesión.
  useEffect(() => {
    let cancelado = false;
    fetch("/api/pedidos", { cache: "no-store" })
      .then(async (res) => {
        if (res.status === 401) {
          window.location.reload();
          return;
        }
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Error al cargar pedidos");
        if (!cancelado) {
          // La entrega llega como la guardó la planilla ("20-11-26"…): se pasa a
          // AAAA-MM-DD para mostrarla bien y poder detectar los atrasos.
          setPedidos(
            ((data.pedidos ?? []) as Pedido[]).map((p) => ({
              ...p,
              fechaEntrega: fechaEntregaAYMD(p.fechaEntrega ?? "") || p.fechaEntrega,
            }))
          );
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelado)
          setError(err instanceof Error ? err.message : "Error desconocido");
      })
      .finally(() => {
        if (!cancelado) setCargando(false);
      });
    return () => {
      cancelado = true;
    };
  }, [version]);

  // Al abrir un pedido se consulta el estado de sus OC (de a una vez por OC).
  useEffect(() => {
    const nuevas = new Set<string>();
    for (const p of pedidos) {
      if (p.pedidoId !== detalleId) continue;
      for (const it of p.items) {
        if (it.ocAsociada && !ocPedidas.current.has(it.ocAsociada)) nuevas.add(it.ocAsociada);
      }
    }
    if (nuevas.size === 0) return;
    const lista = [...nuevas];
    lista.forEach((n) => ocPedidas.current.add(n));
    fetch(`/api/pedidos/mis-oc?ocs=${lista.join(",")}`, { cache: "no-store" })
      .then(async (res) => {
        const d = res.ok ? await res.json() : { ocs: {} };
        const ocs = (d.ocs ?? {}) as Record<string, InfoOC>;
        setOcInfos((prev) => {
          const sig = { ...prev };
          for (const n of lista) sig[n] = ocs[n] ?? null;
          return sig;
        });
      })
      .catch(() => {
        setOcInfos((prev) => {
          const sig = { ...prev };
          for (const n of lista) sig[n] = null;
          return sig;
        });
      });
  }, [detalleId, pedidos]);

  function actualizar() {
    setCargando(true);
    setVersion((v) => v + 1);
  }

  const hoy = hoyYMD();

  const opciones = useMemo(() => {
    const unicos = (f: (p: Pedido) => string) =>
      Array.from(new Set(pedidos.map(f).filter(Boolean))).sort((a, b) =>
        a.localeCompare(b, "es")
      );
    return {
      solicitantes: unicos((p) => p.solicitante),
      centros: unicos((p) => p.centroNegocio || p.centroCodigo),
      etiquetas: Array.from(
        new Set(pedidos.flatMap((p) => p.etiquetas ?? []))
      ).sort((a, b) => a.localeCompare(b, "es")),
    };
  }, [pedidos]);

  // Pedidos que pasan todos los filtros salvo la vista (estado): sobre ellos
  // se calculan los conteos de cada tarjeta.
  const base = useMemo(() => {
    const q = normaliza(busqueda.trim());
    return pedidos.filter((p) => {
      if (fSolicitante && p.solicitante !== fSolicitante) return false;
      if (fCentro && (p.centroNegocio || p.centroCodigo) !== fCentro)
        return false;
      if (fEtiqueta && !(p.etiquetas ?? []).includes(fEtiqueta)) return false;
      const f = p.fecha.slice(0, 10);
      if (desde && f < desde) return false;
      if (hasta && f > hasta) return false;
      if (q) {
        const texto = normaliza(
          [
            p.pedidoId,
            p.solicitante,
            p.centroNegocio,
            p.centroCodigo,
            p.comentario,
            ...(p.etiquetas ?? []),
            ...p.items.map((it) => it.nombre),
          ].join(" ")
        );
        if (!q.split(/\s+/).every((t) => texto.includes(t))) return false;
      }
      return true;
    });
  }, [pedidos, busqueda, fSolicitante, fCentro, fEtiqueta, desde, hasta]);

  const conteo = useMemo(() => {
    const c: Record<Estado | "atrasados" | "urgentes", number> = {
      pendiente: 0,
      parcial: 0,
      completo: 0,
      cerrado: 0,
      anulado: 0,
      atrasados: 0,
      urgentes: 0,
    };
    for (const p of base) {
      c[estadoDe(p)] += 1;
      if (estaAtrasado(p, hoy)) c.atrasados += 1;
      if (esUrgenteAbierto(p)) c.urgentes += 1;
    }
    return c;
  }, [base, hoy]);

  const lista = useMemo(() => {
    const filtrada = base.filter((p) => {
      if (estadosSel.size > 0 && !estadosSel.has(estadoDe(p))) return false;
      if (soloUrgentes && !esUrgenteAbierto(p)) return false;
      if (soloAtrasados && !estaAtrasado(p, hoy)) return false;
      return true;
    });
    const porFecha = (a: Pedido, b: Pedido) => b.fecha.localeCompare(a.fecha);
    return filtrada.sort((a, b) => {
      if (orden === "antiguos") return -porFecha(a, b);
      if (orden === "entrega") {
        // Sin fecha de entrega al final.
        const ea = a.fechaEntrega || "9999";
        const eb = b.fechaEntrega || "9999";
        return ea.localeCompare(eb) || porFecha(a, b);
      }
      if (orden === "urgentes")
        return Number(esUrgenteAbierto(b)) - Number(esUrgenteAbierto(a)) || porFecha(a, b);
      return porFecha(a, b);
    });
  }, [base, estadosSel, soloUrgentes, soloAtrasados, orden, hoy]);

  // Filtros del panel plegable (el contador del botón «Filtros»).
  const nFiltrosExtra = [fSolicitante, fCentro, fEtiqueta].filter(Boolean).length +
    (desde || hasta ? 1 : 0);
  const estadosPorDefecto =
    estadosSel.size === ESTADOS_POR_ATENDER.length &&
    ESTADOS_POR_ATENDER.every((e) => estadosSel.has(e));
  const hayFiltros =
    !estadosPorDefecto ||
    soloUrgentes ||
    soloAtrasados ||
    busqueda !== "" ||
    nFiltrosExtra > 0;

  function alternarEstado(e: Estado) {
    setEstadosSel((prev) => {
      const sig = new Set(prev);
      if (sig.has(e)) sig.delete(e);
      else sig.add(e);
      return sig;
    });
    setVisibles(POR_PAGINA);
  }

  function limpiar() {
    setEstadosSel(new Set(ESTADOS_POR_ATENDER));
    setSoloUrgentes(false);
    setSoloAtrasados(false);
    setBusqueda("");
    setFSolicitante("");
    setFCentro("");
    setFEtiqueta("");
    setDesde("");
    setHasta("");
    setVisibles(POR_PAGINA);
  }

  // Deja una copia del pedido en sessionStorage y abre Enviar Pedido, que la
  // consume para precargar el formulario.
  function repetir(p: Pedido) {
    try {
      sessionStorage.setItem(CLAVE_REPETIR, JSON.stringify(p));
    } catch {
      // Sin sessionStorage el formulario simplemente se abre vacío.
    }
    router.push("/enviar-pedido");
  }

  function alternarSeleccion(id: string) {
    setSeleccion((prev) => {
      const sig = new Set(prev);
      if (sig.has(id)) sig.delete(id);
      else sig.add(id);
      return sig;
    });
  }

  // Agrega y/o quita etiquetas a uno o varios pedidos y refleja el resultado
  // devuelto por el servidor en la lista.
  async function aplicarEtiquetas(
    ids: string[],
    agregar: string[],
    quitar: string[]
  ): Promise<boolean> {
    setGuardandoEt(true);
    setErrorEt(null);
    try {
      const res = await fetch("/api/pedidos/etiquetas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pedidoIds: ids, agregar, quitar }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo guardar la etiqueta.");
      const nuevas = data.etiquetas as Record<string, string[]>;
      setPedidos((prev) =>
        prev.map((p) =>
          nuevas[p.pedidoId] ? { ...p, etiquetas: nuevas[p.pedidoId] } : p
        )
      );
      return true;
    } catch (err) {
      setErrorEt(err instanceof Error ? err.message : "Error desconocido");
      return false;
    } finally {
      setGuardandoEt(false);
    }
  }

  async function etiquetarSeleccion(modo: "agregar" | "quitar") {
    const t = textoEtiqueta.trim().replace(/\s+/g, " ").slice(0, MAX_ETIQUETA);
    if (!t || seleccion.size === 0) return;
    const ok = await aplicarEtiquetas(
      Array.from(seleccion),
      modo === "agregar" ? [t] : [],
      modo === "quitar" ? [t] : []
    );
    if (ok) {
      setTextoEtiqueta("");
      setSeleccion(new Set());
    }
  }

  const mostrados = lista.slice(0, visibles);
  const idxDetalle = detalleId ? lista.findIndex((p) => p.pedidoId === detalleId) : -1;
  const pedidoDetalle = detalleId ? (pedidos.find((p) => p.pedidoId === detalleId) ?? null) : null;
  const irA = (delta: number) => {
    const sig = lista[idxDetalle + delta];
    if (sig) {
      setDetalleId(sig.pedidoId);
      if (idxDetalle + delta >= visibles - 2) setVisibles((v) => v + POR_PAGINA);
    }
  };

  const chipBase =
    "shrink-0 cursor-pointer rounded-xl border border-t-4 px-4 py-2.5 text-left shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-md";
  const chipClase = (activo: boolean) =>
    `${chipBase} ${
      activo
        ? "border-brand bg-brand/15 ring-2 ring-brand"
        : "border-border bg-card hover:bg-muted"
    }`;

  return (
    <div className="space-y-4">
      {/* Estado, búsqueda y orden: quedan a la vista al bajar por la lista. */}
      <div className="space-y-3 bg-background pb-2 lg:sticky lg:top-[76px] lg:z-30">
        <div
          role="group"
          aria-label="Filtrar por estado"
          className="flex gap-2 overflow-x-auto pb-1"
        >
          {TABS_ESTADO.filter(
            (t) =>
              conteo[t.id] > 0 ||
              estadosSel.has(t.id) ||
              ESTADOS_POR_ATENDER.includes(t.id)
          ).map((t) => {
            const activo = estadosSel.has(t.id);
            return (
              <button
                key={t.id}
                type="button"
                aria-pressed={activo}
                onClick={() => alternarEstado(t.id)}
                className={`${chipClase(activo)} ${t.barra} min-w-[112px]`}
              >
                <span
                  className={`flex items-center justify-between text-2xl font-extrabold leading-none ${t.tono}`}
                >
                  {conteo[t.id]}
                  {activo && <span aria-hidden className="text-sm text-primary">✓</span>}
                </span>
                <span className="mt-1 block text-xs font-semibold text-muted-foreground">
                  {t.label}
                </span>
              </button>
            );
          })}
          <span className="mx-1 w-px shrink-0 self-stretch bg-border" aria-hidden />
          {(
            [
              {
                id: "urgentes",
                label: "Urgentes",
                activo: soloUrgentes,
                alternar: () => setSoloUrgentes((v) => !v),
              },
              {
                id: "atrasados",
                label: "Atrasados",
                activo: soloAtrasados,
                alternar: () => setSoloAtrasados((v) => !v),
              },
            ] as const
          )
            .filter((a) => conteo[a.id] > 0 || a.activo)
            .map((a) => (
              <button
                key={a.id}
                type="button"
                aria-pressed={a.activo}
                onClick={() => {
                  a.alternar();
                  setVisibles(POR_PAGINA);
                }}
                className={`${chipClase(a.activo)} border-t-destructive min-w-[112px]`}
              >
                <span className="flex items-center justify-between text-2xl font-extrabold leading-none text-destructive">
                  {conteo[a.id]}
                  {a.activo && <span aria-hidden className="text-sm text-primary">✓</span>}
                </span>
                <span className="mt-1 block text-xs font-semibold text-muted-foreground">
                  {a.label}
                </span>
              </button>
            ))}
        </div>

        <div className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-card p-3 shadow-sm">
          <label className="min-w-[220px] flex-1">
            <span className={labelClass}>Buscar</span>
            <input
              type="search"
              className={fieldClass}
              placeholder="Folio, solicitante, artículo, centro…"
              value={busqueda}
              onChange={(e) => {
                setBusqueda(e.target.value);
                setVisibles(POR_PAGINA);
              }}
            />
          </label>
          <label className="w-full sm:w-64">
            <span className={labelClass}>Ordenar por</span>
            <select
              className={fieldClass}
              value={orden}
              onChange={(e) => setOrden(e.target.value as Orden)}
            >
              <option value="recientes">Más recientes</option>
              <option value="antiguos">Más antiguos</option>
              <option value="entrega">Entrega solicitada más próxima</option>
              <option value="urgentes">Urgentes primero</option>
            </select>
          </label>
          <button
            type="button"
            aria-expanded={filtrosAbiertos}
            onClick={() => setFiltrosAbiertos((v) => !v)}
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-semibold text-primary shadow-sm transition-colors hover:bg-muted"
          >
            Filtros
            {nFiltrosExtra > 0 && (
              <span className="rounded-full bg-brand px-1.5 text-xs font-bold text-brand-foreground">
                {nFiltrosExtra}
              </span>
            )}
            <span aria-hidden className="text-xs text-muted-foreground">
              {filtrosAbiertos ? "▲" : "▼"}
            </span>
          </button>
        </div>
      </div>

      {filtrosAbiertos && (
        <div className="rounded-xl border border-border bg-card p-4 shadow-sm">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label>
              <span className={labelClass}>Solicitante</span>
              <select
                className={fieldClass}
                value={fSolicitante}
                onChange={(e) => setFSolicitante(e.target.value)}
              >
                <option value="">Todos</option>
                {opciones.solicitantes.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className={labelClass}>Centro de negocio</span>
              <select
                className={fieldClass}
                value={fCentro}
                onChange={(e) => setFCentro(e.target.value)}
              >
                <option value="">Todos</option>
                {opciones.centros.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className={labelClass}>Etiqueta</span>
              <select
                className={fieldClass}
                value={fEtiqueta}
                onChange={(e) => setFEtiqueta(e.target.value)}
              >
                <option value="">Todas</option>
                {opciones.etiquetas.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="mt-3 flex flex-wrap items-end gap-3">
            <label>
              <span className={labelClass}>Pedido desde</span>
              <input
                type="date"
                className={`${fieldClass} w-44`}
                value={desde}
                onChange={(e) => setDesde(e.target.value)}
              />
            </label>
            <label>
              <span className={labelClass}>Pedido hasta</span>
              <input
                type="date"
                className={`${fieldClass} w-44`}
                value={hasta}
                onChange={(e) => setHasta(e.target.value)}
              />
            </label>
            <div className="flex flex-wrap gap-2">
              {[
                { label: "Últimos 7 días", d: sumaDias(hoy, -7), h: "" },
                { label: "Últimos 30 días", d: sumaDias(hoy, -30), h: "" },
                { label: "Este mes", d: `${hoy.slice(0, 8)}01`, h: "" },
              ].map((r) => (
                <button
                  key={r.label}
                  type="button"
                  onClick={() => {
                    setDesde(r.d);
                    setHasta(r.h);
                  }}
                  className={`inline-flex h-10 items-center rounded-lg border px-3 text-sm font-semibold shadow-sm transition-colors ${
                    desde === r.d && hasta === r.h
                      ? "border-brand bg-brand/15 text-primary"
                      : "border-border bg-card text-primary hover:bg-muted"
                  }`}
                >
                  {r.label}
                </button>
              ))}
              {(desde || hasta) && (
                <button
                  type="button"
                  onClick={() => {
                    setDesde("");
                    setHasta("");
                  }}
                  className="inline-flex h-10 items-center rounded-lg px-3 text-sm font-semibold text-accent hover:underline"
                >
                  Quitar fechas
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      )}
      {cargando && pedidos.length === 0 && (
        <p className="text-sm text-muted-foreground">Cargando pedidos…</p>
      )}
      {!cargando && !error && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted-foreground">
          <span>
            {lista.length === pedidos.length
              ? `${lista.length} pedido${lista.length === 1 ? "" : "s"}`
              : `${lista.length} de ${pedidos.length} pedidos`}
          </span>
          {mostrados.length > 0 && (
            <button
              type="button"
              onClick={() =>
                setSeleccion(
                  mostrados.every((p) => seleccion.has(p.pedidoId))
                    ? new Set()
                    : new Set(mostrados.map((p) => p.pedidoId))
                )
              }
              className="font-semibold text-accent hover:underline"
            >
              {mostrados.every((p) => seleccion.has(p.pedidoId))
                ? "Deseleccionar visibles"
                : "Seleccionar visibles"}
            </button>
          )}
          <span className="ml-auto flex flex-wrap items-center gap-2">
            {hayFiltros && (
              <button
                type="button"
                onClick={limpiar}
                className="font-semibold text-accent hover:underline"
              >
                Restablecer filtros
              </button>
            )}
            <button
              type="button"
              onClick={actualizar}
              disabled={cargando}
              className="inline-flex h-8 items-center rounded-lg border border-border bg-card px-3 text-xs font-semibold text-primary shadow-sm transition-colors hover:bg-muted disabled:opacity-50"
            >
              Actualizar
            </button>
          </span>
        </div>
      )}
      {!cargando && !error && lista.length === 0 && (
        <p className="rounded-xl border border-dashed border-border bg-card p-8 text-center text-sm text-muted-foreground">
          {pedidos.length === 0
            ? "Aún no hay pedidos registrados para tu área."
            : "Ningún pedido coincide con los filtros."}
        </p>
      )}

      <ul className="space-y-2">
        {mostrados.map((p) => {
          const e = estadoDe(p);
          const estado = ESTADOS[e];
          const recibidos = p.items.filter(
            (it) => estadoLinea(it) === "completo"
          ).length;
          const vigentes = p.items.filter((it) => !it.anulado);
          const pct = vigentes.length
            ? Math.round((recibidos / vigentes.length) * 100)
            : 0;
          const tarde = estaAtrasado(p, hoy);
          const rel = relativoEntrega(p, e, hoy);
          const sel = detalleId === p.pedidoId;
          return (
            <li
              key={p.pedidoId}
              className={`rounded-xl border border-l-[6px] bg-card shadow-sm transition-all hover:-translate-y-px hover:shadow-md ${
                tarde ? "border-l-destructive" : FRANJA[e]
              } ${sel ? "border-brand ring-2 ring-brand" : tarde ? "border-destructive/40" : "border-border"}`}
            >
              <div className="flex items-center">
                <label className="flex shrink-0 cursor-pointer items-center self-stretch pl-3 pr-1">
                  <input
                    type="checkbox"
                    checked={seleccion.has(p.pedidoId)}
                    onChange={() => alternarSeleccion(p.pedidoId)}
                    aria-label={`Seleccionar pedido ${p.pedidoId}`}
                    className="h-4 w-4 accent-[#0369a1]"
                  />
                </label>
                <button
                  type="button"
                  aria-haspopup="dialog"
                  onClick={() => setDetalleId(p.pedidoId)}
                  title="Ver el detalle del pedido"
                  className="grid min-w-0 flex-1 cursor-pointer grid-cols-[auto_1fr] items-center gap-x-4 gap-y-1 px-3 py-3 text-left lg:grid-cols-[minmax(0,210px)_minmax(0,1.5fr)_170px_minmax(0,170px)_20px]"
                >
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-base font-extrabold text-primary">{p.pedidoId}</span>
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${estado.chip}`}>
                      {estado.label}
                    </span>
                  </span>
                  <span className="flex flex-wrap items-center gap-1.5">
                    {muestraEtiquetaUrgente(p) && (
                      <span className="rounded-full bg-brand px-2 py-0.5 text-[11px] font-bold text-brand-foreground">
                        ⚡ Urgente
                      </span>
                    )}
                    {tarde && (
                      <span className="rounded-full bg-destructive px-2 py-0.5 text-[11px] font-semibold text-destructive-foreground">
                        Atrasado
                      </span>
                    )}
                    <InsigniaChat cantidad={noLeidos[p.pedidoId] ?? 0} />
                  </span>
                  <span className="col-span-2 min-w-0 lg:col-span-1 lg:col-start-2 lg:row-start-1">
                    <span className="block truncate text-sm font-bold text-card-foreground">
                      {p.centroNegocio || p.centroCodigo || "—"}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {p.solicitante || "—"}
                    </span>
                  </span>
                  <span className="col-span-2 text-xs lg:col-span-1">
                    {rel ? (
                      <span className={`block ${rel.clase}`}>{rel.texto}</span>
                    ) : (
                      <span className="block text-muted-foreground">Entrega {formatFecha(p.fechaEntrega)}</span>
                    )}
                    <span className="block text-muted-foreground">Pedido {formatFecha(p.fecha)}</span>
                  </span>
                  <span className="col-span-2 lg:col-span-1">
                    <span className="flex items-center gap-2 text-xs font-semibold text-card-foreground">
                      <span className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                        <span
                          className={`block h-full rounded-full ${BARRA_AVANCE[e]}`}
                          style={{ width: `${Math.max(pct, pct > 0 ? 6 : 0)}%` }}
                        />
                      </span>
                      <span className="whitespace-nowrap tabular-nums">
                        {recibidos} de {vigentes.length}
                      </span>
                    </span>
                    <span className="block text-[11px] text-muted-foreground">artículos recibidos</span>
                  </span>
                  <span aria-hidden className="hidden text-lg text-muted-foreground lg:block">›</span>
                </button>
              </div>

              {p.etiquetas.length > 0 && (
                <div className="flex flex-wrap gap-1.5 px-4 pb-3 pl-10">
                  {p.etiquetas.map((t) => (
                    <Chip
                      key={t}
                      texto={t}
                      activo={fEtiqueta === t}
                      onClick={() => setFEtiqueta(fEtiqueta === t ? "" : t)}
                    />
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {pedidoDetalle && (
        <PanelPedido
          p={pedidoDetalle}
          posicion={idxDetalle >= 0 ? { n: idxDetalle + 1, total: lista.length } : null}
          onAnterior={idxDetalle > 0 ? () => irA(-1) : undefined}
          onSiguiente={idxDetalle >= 0 && idxDetalle < lista.length - 1 ? () => irA(1) : undefined}
          onCerrar={() => setDetalleId(null)}
          ocs={ocInfos}
          hoy={hoy}
          noLeidos={noLeidos[pedidoDetalle.pedidoId] ?? 0}
          onActividad={refrescarNoLeidos}
          sugerencias={opciones.etiquetas}
          guardandoEt={guardandoEt}
          onAplicar={(agregar, quitar) => aplicarEtiquetas([pedidoDetalle.pedidoId], agregar, quitar)}
          onRepetir={() => repetir(pedidoDetalle)}
        />
      )}

      {seleccion.size > 0 && (
        <div className="sticky bottom-3 z-30 rounded-xl border border-border bg-card p-3 shadow-lg">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-primary">
              {seleccion.size} seleccionado{seleccion.size === 1 ? "" : "s"}
            </span>
            <input
              type="text"
              list="etiquetas-existentes"
              value={textoEtiqueta}
              maxLength={MAX_ETIQUETA}
              onChange={(e) => setTextoEtiqueta(e.target.value)}
              placeholder="Etiqueta (p. ej. Calderas)"
              className={`${fieldClass} !w-full sm:!w-56`}
            />
            <datalist id="etiquetas-existentes">
              {opciones.etiquetas.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
            <button
              type="button"
              onClick={() => etiquetarSeleccion("agregar")}
              disabled={guardandoEt || !textoEtiqueta.trim()}
              className="inline-flex h-10 items-center rounded-lg bg-accent px-3 text-sm font-bold text-accent-foreground shadow-sm transition-colors hover:bg-accent-hover disabled:opacity-40"
            >
              {guardandoEt ? "Guardando…" : "Etiquetar"}
            </button>
            <button
              type="button"
              onClick={() => etiquetarSeleccion("quitar")}
              disabled={guardandoEt || !textoEtiqueta.trim()}
              className="inline-flex h-10 items-center rounded-lg border border-border bg-card px-3 text-sm font-semibold text-primary shadow-sm transition-colors hover:bg-muted disabled:opacity-40"
            >
              Quitar etiqueta
            </button>
            <button
              type="button"
              onClick={() => {
                setSeleccion(new Set());
                setErrorEt(null);
              }}
              className="ml-auto text-sm font-semibold text-muted-foreground hover:underline"
            >
              Cancelar
            </button>
          </div>
          {errorEt && (
            <p role="alert" className="mt-2 text-sm font-medium text-destructive">
              {errorEt}
            </p>
          )}
        </div>
      )}

      {lista.length > visibles && (
        <div className="text-center">
          <button
            type="button"
            onClick={() => setVisibles((v) => v + POR_PAGINA)}
            className="inline-flex h-10 items-center rounded-lg border border-border bg-card px-4 text-sm font-semibold text-primary shadow-sm transition-colors hover:bg-muted"
          >
            Ver más ({lista.length - visibles} restantes)
          </button>
        </div>
      )}
    </div>
  );
}
