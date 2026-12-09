// Clasificador 1 (AREA_TRAB) y Clasificador 2 (AREA_NEG): "código - descripción".
export const CLASIFICADORES_1 = [
  "01 PSM - Mantenimiento",
  "02 PST - Correctivos",
  "03 PSP - Correctivos generados por Área Comercial",
  "04 STT - Generales Servicio Técnico",
  "05 INT - Instalaciones",
  "06 RCT - Refacciones de Central Térmica",
  "07 RBP - Redes de Baja Presión",
  "08 ING - Ingeniería",
  "09 PSEI - Emergencia Dia Inhábil",
  "10 GNR - General Empresa",
  "11 PSE - Emergencia Diurna",
  "12 PSG - Periodo de Garantía",
  "13 CDI - B2C - Campaña de Invierno",
  "14 B2C - B2C - Cambio de medidores",
  "15 TYP - Transición y Postventa",
];

export const CLASIFICADORES_2 = [
  "01 SDC - Sala de Calderas",
  "02 SDB - Sala de Bombas",
  "03 VDA - Verticales Dist. Aguas y Calefacción",
  "04 MDA - Manejo de Aire",
  "05 GRE - Grupo Electrógeno",
  "06 PST - Paneles Solares Térmicos",
  "07 OTR - Otros",
  "08 CAL - Calefacción",
  "09 CLI - Climatización",
  "10 GNR - General Empresa",
];

// Códigos que en la lista de Defontana (Configuración Compras → Campos) se
// llaman distinto que acá (revisado el 2026-12-07).
const EN_DEFONTANA: Record<string, string> = {
  "04STT": "4STT",
  "13CDI": "13B2C",
  "14B2C": "14CCM",
};

/** "06 RCT - Refacciones de Central Térmica" → "06RCT", como aparece en la lista de Defontana. */
export function clasificadorOC(valor: string | undefined): string {
  const codigo = (valor ?? "").split(" - ")[0].replace(/\s+/g, "");
  return EN_DEFONTANA[codigo] ?? codigo;
}

// Opciones de los campos personalizados «Estado» y «Tipo Compra» de la OC
// (listas del ERP de Defontana, vistas el 2026-12-09).
export const ESTADOS_OC = [
  "Pagada con Cheque",
  "Pagada con Tarjeta Crédito",
  "Pagada en RindeGastos",
  "Pagada cargo Bancario",
  "Crédito",
];

export const TIPOS_COMPRA_OC = ["Facturas por recibir", "Costo Directo"];
