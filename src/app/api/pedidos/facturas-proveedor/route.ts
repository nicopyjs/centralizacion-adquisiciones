import { NextResponse } from "next/server";
import { haySesion } from "@/lib/auth";
import {
  detalleFacturaCompra,
  facturasDeProveedor,
  recepcionOC,
} from "@/lib/defontana";

/**
 * Facturas del proveedor de una OC, para elegir la correcta al ingresar un PE_CD
 * (en vez de digitar un N° cualquiera). Solo lectura.
 *
 * GET ?oc=4904                          → { proveedor, rut, facturas: [...] }
 * GET ?oc=4904&factura=1949063&tipo=FCA → además { detalle } de esa factura
 */
export async function GET(request: Request) {
  if (!(await haySesion())) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  const p = new URL(request.url).searchParams;
  const oc = Number(p.get("oc"));
  if (!Number.isInteger(oc) || oc <= 0 || oc > 99_999_999) {
    return NextResponse.json({ error: "N° de OC inválido." }, { status: 400 });
  }
  try {
    const o = await recepcionOC(oc);
    if (!o) return NextResponse.json({ error: `La OC ${oc} no existe en Defontana.` }, { status: 404 });
    if (!o.proveedorRut) {
      return NextResponse.json({ error: "La OC no trae proveedor." }, { status: 422 });
    }
    const facturas = await facturasDeProveedor(o.proveedorRut);
    const numero = Number(p.get("factura"));
    let detalle = null;
    if (numero) {
      const f = facturas.find((x) => x.numero === numero && (!p.get("tipo") || x.tipo === p.get("tipo")));
      if (!f) {
        return NextResponse.json(
          { error: `La factura ${numero} no es de ${o.proveedorNombre}.` },
          { status: 404 }
        );
      }
      detalle = await detalleFacturaCompra(o.proveedorRut, f.tipo, f.numero).catch(() => null);
    }
    return NextResponse.json({
      proveedor: o.proveedorNombre,
      rut: o.proveedorRut,
      facturas,
      ...(numero ? { detalle } : {}),
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Error desconocido" },
      { status: 502 }
    );
  }
}
