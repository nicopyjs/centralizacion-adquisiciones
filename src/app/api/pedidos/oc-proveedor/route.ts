import { NextResponse } from "next/server";
import { haySesion } from "@/lib/auth";
import { recepcionOC, resumenDocsOC, type ResumenDocsOC } from "@/lib/defontana";

// El proveedor de una OC no cambia, pero su estado sí (se aprueba, se recibe):
// se recuerda mientras viva la instancia, y el estado solo unos minutos.
const cache = new Map<string, { proveedor: string; estado: string; fecha: string; ts: number }>();
const VIGENCIA_MS = 5 * 60_000;
const cacheDocs = new Map<string, { docs: ResumenDocsOC; ts: number }>();

/**
 * Proveedor de cada OC de Defontana. Alimenta los filtros «Proveedor» y «N° de
 * OC» de Gestión de Pedidos: la planilla guarda solo el N° de OC.
 *
 * GET ?ocs=4800,4805  →  { proveedores: { "4800": "NOMBRE", ... },
 *                          estados: { "4800": "Aprobado", ... },
 *                          fechas: { "4800": "2026-11-26", ... } }
 * (las OC que Defontana no encuentra se omiten)
 */
export async function GET(request: Request) {
  if (!(await haySesion())) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  const numeros = Array.from(
    new Set(
      (new URL(request.url).searchParams.get("ocs") ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter((s) => /^\d{1,8}$/.test(s))
    )
  ).slice(0, 60);

  // ?docs=1: solo cuántas facturas y partes de entrada tiene cada OC.
  if (new URL(request.url).searchParams.get("docs") === "1") {
    const docs: Record<string, ResumenDocsOC> = {};
    const faltan = numeros.filter((n) => {
      const hit = cacheDocs.get(n);
      if (hit && Date.now() - hit.ts < VIGENCIA_MS) {
        docs[n] = hit.docs;
        return false;
      }
      return true;
    });
    for (let i = 0; i < faltan.length; i += 5) {
      await Promise.all(
        faltan.slice(i, i + 5).map(async (n) => {
          const { completo, ...r } = await resumenDocsOC(Number(n));
          docs[n] = r;
          if (completo) cacheDocs.set(n, { docs: r, ts: Date.now() });
        })
      );
    }
    return NextResponse.json({ docs });
  }

  const proveedores: Record<string, string> = {};
  const estados: Record<string, string> = {};
  const fechas: Record<string, string> = {};
  const pendientes = numeros.filter((n) => {
    const hit = cache.get(n);
    if (hit && Date.now() - hit.ts < VIGENCIA_MS) {
      proveedores[n] = hit.proveedor;
      estados[n] = hit.estado;
      fechas[n] = hit.fecha;
      return false;
    }
    return true;
  });

  // De 5 en 5 para no saturar a Defontana.
  for (let i = 0; i < pendientes.length; i += 5) {
    await Promise.all(
      pendientes.slice(i, i + 5).map(async (n) => {
        try {
          const oc = await recepcionOC(Number(n));
          if (oc?.proveedorNombre) {
            cache.set(n, {
              proveedor: oc.proveedorNombre,
              estado: oc.estadoTexto,
              fecha: oc.fecha,
              ts: Date.now(),
            });
            proveedores[n] = oc.proveedorNombre;
            estados[n] = oc.estadoTexto;
            fechas[n] = oc.fecha;
          }
        } catch {
          // error transitorio: se reintenta en la próxima consulta
        }
      })
    );
  }
  return NextResponse.json({ proveedores, estados, fechas });
}
