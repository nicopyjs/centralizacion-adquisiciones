import { NextResponse } from "next/server";
import { areaLabel, getSesion } from "@/lib/auth";
import { resumenDocsOC } from "@/lib/defontana";
import { getGoogleEmail } from "@/lib/google-oauth";
import { articulosSheetId, readRange } from "@/lib/google-sheets";
import { esDeSolicitante, nombresPropios, sigueAutorizado } from "@/lib/usuarios";

/**
 * Lo que ve un solicitante de una OC: sin saldos, pagos ni total de la OC. El precio
 * unitario neto va solo para supervisores y solo de los artículos de sus pedidos.
 */
export type InfoOCSegura = {
  proveedor: string;
  estado: string;
  /** "YYYY-MM-DD" */
  fecha: string;
  facturas: number;
  inventario: Record<string, number>;
  /** Cantidad pedida y recibida de cada artículo de la OC, por código. */
  lineas: Record<string, LineaSegura>;
};

export type LineaSegura = {
  pedida: number;
  recibida: number;
  /** Precio unitario neto en la OC, ya con descuento. */
  precio?: number;
  /** La OC trae el artículo a precios distintos: `precio` es el promedio. */
  precioVaria?: boolean;
};

type InfoInterna = Omit<InfoOCSegura, "lineas"> & {
  lineas: Record<string, { pedida: number; recibida: number; monto: number; precioVaria?: boolean }>;
};

/** Deja la OC como la puede ver la sesión: precios solo de `codigos` (vacío = ninguno). */
function paraSesion(info: InfoInterna, codigos: Set<string> | undefined): InfoOCSegura {
  const lineas: Record<string, LineaSegura> = {};
  for (const [cod, l] of Object.entries(info.lineas)) {
    const linea: LineaSegura = { pedida: l.pedida, recibida: l.recibida };
    if (codigos?.has(cod) && l.pedida > 0 && l.monto > 0) {
      linea.precio = l.monto / l.pedida;
      if (l.precioVaria) linea.precioVaria = true;
    }
    lineas[cod] = linea;
  }
  return { ...info, lineas };
}

const cache = new Map<string, { info: InfoInterna; ts: number }>();
const VIGENCIA_MS = 5 * 60_000;

/**
 * Estado de las OC de los pedidos que el solicitante puede ver: proveedor, estado, qué
 * llegó de cada artículo y si hay factura, PE_CD o PE. Solo para sesiones de supervisor o
 * maestro, y solo de OC asociadas a pedidos que esa cuenta ve. Los supervisores reciben
 * además el precio unitario de sus artículos; los maestros no.
 *
 * GET ?ocs=4820,4821  →  { ocs: { "4820": InfoOCSegura, ... } }  (las OC que no existen se omiten)
 */
export async function GET(request: Request) {
  const sesion = await getSesion();
  if (!sesion || sesion.perfil === "adquisiciones" || !sesion.area) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  const pedidas = Array.from(
    new Set(
      (new URL(request.url).searchParams.get("ocs") ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter((s) => /^\d{1,8}$/.test(s))
    )
  ).slice(0, 40);
  if (pedidas.length === 0) return NextResponse.json({ ocs: {} });

  try {
    // Solo las OC de pedidos del área de la sesión y, si corresponde, propios.
    const email = await getGoogleEmail();
    if (sesion.perfil === "supervisor" && !(await sigueAutorizado(email, sesion.area))) {
      return NextResponse.json({ error: "No autorizado." }, { status: 401 });
    }
    const propios = await nombresPropios(email);
    const area = areaLabel(sesion.area).toLowerCase();
    const rows = await readRange(articulosSheetId(), "Pedidos!A2:AA");
    // OC → códigos de artículo de los pedidos que esta cuenta ve.
    const permitidas = new Map<string, Set<string>>();
    for (const r of rows) {
      const oc = String(r[26] ?? "").trim();
      if (!oc) continue;
      if (String(r[3] ?? "").trim().toLowerCase() !== area) continue;
      if (!esDeSolicitante(propios, String(r[2] ?? ""))) continue;
      const codigos = permitidas.get(oc) ?? new Set<string>();
      codigos.add(String(r[11] ?? "").trim());
      permitidas.set(oc, codigos);
    }

    const ocs: Record<string, InfoOCSegura> = {};
    const conPrecio = sesion.perfil === "supervisor";
    const entregar = (n: string, info: InfoInterna) => {
      ocs[n] = paraSesion(info, conPrecio ? permitidas.get(n) : undefined);
    };
    const numeros = pedidas.filter((n) => permitidas.has(n));
    const faltan = numeros.filter((n) => {
      const hit = cache.get(n);
      if (hit && Date.now() - hit.ts < VIGENCIA_MS) {
        entregar(n, hit.info);
        return false;
      }
      return true;
    });
    for (let i = 0; i < faltan.length; i += 5) {
      await Promise.all(
        faltan.slice(i, i + 5).map(async (n) => {
          try {
            const r = await resumenDocsOC(Number(n));
            if (!r.estado) return; // Defontana no la encontró
            const info: InfoInterna = {
              proveedor: r.proveedor,
              estado: r.estado,
              fecha: r.fecha,
              facturas: r.facturas,
              inventario: r.inventario,
              lineas: r.lineas,
            };
            entregar(n, info);
            if (r.completo) cache.set(n, { info, ts: Date.now() });
          } catch {
            // error transitorio: se reintenta en la próxima consulta
          }
        })
      );
    }
    return NextResponse.json({ ocs });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
