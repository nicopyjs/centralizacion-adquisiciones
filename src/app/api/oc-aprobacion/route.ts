import { NextResponse } from "next/server";
import { areasAprobador, puedeAprobar, puedeResponder } from "@/lib/aprobadores-oc";
import { aprobarOC, detalleOC } from "@/lib/defontana";
import { getGoogleEmail } from "@/lib/google-oauth";
import { consultasVigentes, leerHistorial } from "@/lib/oc-consultas";
import { cerrarOCAprobada, contarOCPorAprobar, listarOCPendientes, ocsPorAprobar } from "@/lib/oc-aprobacion";

export const dynamic = "force-dynamic";

/** OC «Ingresado» de Defontana de las áreas que ve la cuenta. */
export async function GET(request: Request) {
  const email = await getGoogleEmail();
  const areas = await areasAprobador(email);
  if (areas.length === 0) return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  try {
    // Solo el conteo, para la insignia del navbar.
    if (new URL(request.url).searchParams.get("contar")) {
      return NextResponse.json({ pendientes: await contarOCPorAprobar(areas) });
    }
    const pendientes = await ocsPorAprobar(areas);
    const ocs = (
      await Promise.all(
        pendientes.map(async (p) => {
          const d = await detalleOC(p.numero).catch(() => null);
          if (!d || d.estado !== "Ingresado") return null;
          return {
            numero: p.numero,
            folio: p.folio,
            area: p.area,
            creadaPor: p.creadaPor,
            solicitante: p.solicitante,
            presupuesto: p.presupuesto,
            ts: p.ts,
            proveedor: d.proveedor || p.proveedor,
            centro: d.centro || p.centro,
            fecha: d.fecha || p.fecha,
            neto: d.neto,
            iva: d.iva,
            total: d.total,
            moneda: d.moneda,
            consultas: await consultasVigentes(p.numero, d.lineas.map((l) => l.linea)).catch(() => ({})),
            historial: await leerHistorial(p.numero).catch(() => []),
            lineas: d.lineas.map((l) => ({
              linea: l.linea,
              codigo: l.codigo,
              descripcion: l.descripcion,
              cantidad: l.pedida,
              precio: l.precio,
            })),
          };
        })
      )
    ).filter((o) => o !== null);
    return NextResponse.json({
      ocs,
      puedeAprobar: await puedeAprobar(email),
      puedeResponder: await puedeResponder(email),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

/**
 * Aprueba una OC pendiente (ApproveCommercial en Defontana). Body: { numero }.
 * Solo OC «Ingresado» de las áreas del aprobador.
 */
export async function POST(request: Request) {
  const email = await getGoogleEmail();
  const areas = await areasAprobador(email);
  if (areas.length === 0) return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  if (!(await puedeAprobar(email))) {
    return NextResponse.json({ error: "Tu cuenta puede ver las OC, pero no aprobarlas." }, { status: 403 });
  }
  let numero = 0;
  try {
    numero = Number((await request.json())?.numero);
  } catch {
    // numero queda en 0
  }
  if (!Number.isInteger(numero) || numero <= 0) {
    return NextResponse.json({ error: "N° de OC inválido." }, { status: 400 });
  }
  try {
    const oc = (await ocsPorAprobar(areas)).find((x) => x.numero === numero);
    if (!oc) {
      return NextResponse.json({ error: "OC no encontrada entre tus pendientes." }, { status: 404 });
    }
    const p = (await listarOCPendientes()).find((x) => x.numero === numero);
    const d = await detalleOC(numero);
    if (!d) return NextResponse.json({ error: "La OC no existe en Defontana." }, { status: 404 });
    // Con consultas abiertas no se aprueba: primero hay que marcarlas como aclaradas.
    // Las de artículos que ya no están en la OC no cuentan.
    const abiertas = Object.keys(await consultasVigentes(numero, d.lineas.map((l) => l.linea))).length;
    if (abiertas > 0) {
      return NextResponse.json(
        { error: `La OC ${numero} tiene ${abiertas} artículo(s) en consulta. Márcalos como aclarados antes de aprobar.` },
        { status: 409 }
      );
    }
    // Si ya estaba aprobada (p. ej. desde Defontana), solo se cierra el aviso.
    if (d.estado === "Ingresado") await aprobarOC(numero);
    else if (d.estado === "Anulado") {
      return NextResponse.json({ error: "La OC está anulada." }, { status: 409 });
    }
    console.log(`OC ${numero} aprobada por ${email}`);
    // Se avisa siempre que la OC tenga un pedido de la planilla. Si no nació en la app
    // (sin registro), el correo sale desde la cuenta de quien aprueba.
    const aviso =
      p ??
      (oc.folio && oc.areaPedido
        ? {
            numero,
            folio: oc.folio,
            area: oc.areaPedido,
            proveedor: oc.proveedor || undefined,
            enviadoPor: email!,
            ts: Date.now(),
          }
        : null);
    if (aviso) await cerrarOCAprobada(aviso, email ?? undefined).catch((err) =>
      console.error("Aviso de aprobación falló:", err instanceof Error ? err.message : err)
    );
    return NextResponse.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
