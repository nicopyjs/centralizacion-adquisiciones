import type { EventoConsulta } from "@/lib/oc-consultas";

const TITULO: Record<EventoConsulta["tipo"], string> = {
  consulta: "Consulta",
  respuesta: "Respuesta",
  aclarado: "Aclarado",
  anulada: "OC anulada · motivo",
};

const COLOR: Record<EventoConsulta["tipo"], string> = {
  consulta: "text-red-700",
  respuesta: "text-primary",
  aclarado: "text-emerald-800",
  anulada: "text-red-700",
};

const cuando = (ts: number) =>
  new Date(ts).toLocaleString("es-CL", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/** Conversación de una consulta de OC, en orden: quién, cuándo y qué dijo. */
export default function HistorialConsultas({ eventos }: { eventos: EventoConsulta[] }) {
  return (
    <ul className="space-y-0.5">
      {eventos.map((e, i) => (
        <li key={`${e.ts}-${i}`} className="text-[11px] leading-snug">
          <span className={`font-bold ${COLOR[e.tipo]}`}>{TITULO[e.tipo]}</span>{" "}
          <span className="text-muted-foreground">
            {e.por.replace("@nebchile.cl", "")} · {cuando(e.ts)}
          </span>
          <span className="block whitespace-pre-wrap text-card-foreground">{e.texto}</span>
        </li>
      ))}
    </ul>
  );
}
