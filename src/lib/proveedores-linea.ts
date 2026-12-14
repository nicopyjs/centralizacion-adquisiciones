/**
 * Proveedores con línea de crédito. La línea pactada es un acuerdo comercial (no sale de
 * Defontana): por ahora se edita aquí. Para sumar un proveedor, agregar una fila.
 */
export type ProveedorConLinea = {
  id: string;
  nombre: string;
  rut: string;
  /** CLP */
  lineaPactada: number;
};

export const PROVEEDORES_CON_LINEA: ProveedorConLinea[] = [
  { id: "anwo", nombre: "ANWO", rut: "99.574.860-6", lineaPactada: 150_000_000 },
  // Línea pactada de prueba (valor provisorio): reemplazar por la real.
  { id: "bosch", nombre: "ROBERT BOSCH", rut: "96.853.390-8", lineaPactada: 50_000_000 },
  { id: "jireh", nombre: "DUCTOS JIREH", rut: "77.215.425-9", lineaPactada: 30_000_000 },
  { id: "dimaco", nombre: "DIMACO", rut: "93.072.000-3", lineaPactada: 40_000_000 },
];
