import { NextResponse } from "next/server";
import { haySesionProveedores } from "@/lib/auth";
import { guardarLineaPactada } from "@/lib/proveedores-linea";
import { proveedorPorRut, rutClave } from "@/lib/proveedores-maestro";
import { PROVEEDORES_CON_LINEA } from "@/lib/proveedores-linea";

/** Tope de cordura: 100 mil millones de pesos. */
const MAXIMO = 100_000_000_000;

/** PUT { rut, monto } → guarda la línea pactada de ese proveedor (0 = sin línea). Solo Adquisiciones. */
export async function PUT(request: Request) {
  if (!(await haySesionProveedores())) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  const body = (await request.json().catch(() => null)) as { rut?: unknown; monto?: unknown } | null;
  const rut = typeof body?.rut === "string" ? body.rut : "";
  const monto = body?.monto;
  if (!rutClave(rut)) return NextResponse.json({ error: "Falta el RUT del proveedor." }, { status: 400 });
  if (typeof monto !== "number" || !Number.isFinite(monto) || monto < 0 || monto > MAXIMO) {
    return NextResponse.json({ error: "El monto debe ser un número de pesos, 0 o mayor." }, { status: 400 });
  }
  const conocido =
    PROVEEDORES_CON_LINEA.some((p) => rutClave(p.rut) === rutClave(rut)) || !!(await proveedorPorRut(rut).catch(() => undefined));
  if (!conocido) return NextResponse.json({ error: "Proveedor no encontrado." }, { status: 404 });
  await guardarLineaPactada(rut, monto);
  return NextResponse.json({ ok: true, lineaPactada: Math.round(monto) });
}
