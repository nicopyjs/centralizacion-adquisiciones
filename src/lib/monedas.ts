/** Monedas en que se puede emitir una OC (códigos de Defontana, Sale/GetAllCoinsId). */
export const MONEDAS_OC = [
  { codigo: "PESO", nombre: "Pesos", simbolo: "$", tcMin: 1, tcMax: 1 },
  // El rango del tipo de cambio solo ataja errores de tipeo (un 41 en vez de 41.000).
  { codigo: "USD", nombre: "Dólar", simbolo: "US$", tcMin: 500, tcMax: 2000 },
  { codigo: "UF", nombre: "UF", simbolo: "UF", tcMin: 30_000, tcMax: 80_000 },
] as const;

export type MonedaOC = (typeof MONEDAS_OC)[number]["codigo"];

/** Datos de la moneda de origen de una OC que no es en pesos. */
export type MonedaDeOC = { codigo: string; tipoCambio: number; neto: number; total: number };

export const enMoneda = (codigo: string, n: number) =>
  `${MONEDAS_OC.find((m) => m.codigo === codigo)?.simbolo ?? codigo} ${n.toLocaleString("es-CL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** «US$ 24,99 · tipo de cambio 950» */
export const textoMoneda = (m: MonedaDeOC) =>
  `${enMoneda(m.codigo, m.total)} · tipo de cambio ${m.tipoCambio.toLocaleString("es-CL")}`;
