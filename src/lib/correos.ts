/**
 * Destinatarios fijos de los correos del sistema (todos @nebchile.cl).
 * `GERENCIA_EMAIL` puede definirse como variable de entorno (lista separada
 * por comas) para no tocar el código si cambia la dirección.
 */
export const DESTINATARIO_ADQUISICIONES = "adquisiciones@nebchile.cl";

export const GERENCIA_EMAILS: string[] = (
  process.env.GERENCIA_EMAIL || "gerencia@nebchile.cl"
)
  .split(/[,;]/)
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);

/** Correo del grupo de cada área, según la columna "Área" de la planilla. */
const EMAIL_AREA: Record<string, string> = {
  refacciones: "refacciones@nebchile.cl",
  "servicio técnico": "serviciotecnico@nebchile.cl",
  instalaciones: "instalaciones@nebchile.cl",
  "transición y postventa": "typ@nebchile.cl",
};

export function emailDeArea(label: string): string | null {
  return EMAIL_AREA[label.trim().toLowerCase()] ?? null;
}

/**
 * Quien aprueba las OC de cada área en Defontana: recibe un correo aparte (fuera
 * de la cadena del pedido) cuando una OC queda «Ingresado» esperando aprobación.
 */
const SUPERVISOR_OC: Record<string, string> = {
  instalaciones: "felipe.bustos@nebchile.cl",
  refacciones: "felipe.bustos@nebchile.cl",
  "servicio técnico": "ercio@nebchile.cl",
  "transición y postventa": "ercio@nebchile.cl",
};

export function supervisorOC(area: string): string | null {
  return SUPERVISOR_OC[area.trim().toLowerCase()] ?? null;
}
