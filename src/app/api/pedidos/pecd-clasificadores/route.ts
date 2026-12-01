import { NextResponse } from "next/server";
import { haySesion } from "@/lib/auth";
import { ambienteDefontana, leerClasificadoresInventario } from "@/lib/defontana";
import { articulosSheetId, readRange } from "@/lib/google-sheets";

const PEDIDOS_SHEET = "Pedidos";
/** Código del maestro de clasificadores: número y sigla, p. ej. «05 INT». */
const CODIGO_MAESTRO = /^\d+ [A-Za-z0-9]+$/;

const str = (v: unknown) => (typeof v === "string" ? v.trim() : v == null ? "" : String(v));
/** «05 INT - Instalaciones» → «05 INT». */
const codigo = (v: string) => {
  const t = v.trim().split(/\s+/);
  return /^\d+$/.test(t[0] ?? "") && /^[A-Za-z0-9]+$/.test(t[1] ?? "") ? `${t[0]} ${t[1]}` : (t[0] ?? "");
};

/**
 * Lista de solo lectura: los PE_CD (parte de entrada costo directo) hechos desde
 * esta página, con los clasificadores que tienen en Defontana y los que debieron
 * llevar según el pedido. Sirve para completar a mano en el ERP los que se
 * crearon con el código corto («05» en vez de «05 INT»).
 *
 * GET → { ambiente, total, aCorregir, items: [...] }
 */
export async function GET() {
  if (!(await haySesion())) {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }
  try {
    const rows = await readRange(articulosSheetId(), `${PEDIDOS_SHEET}!A2:AA`);
    // Folio de PE_CD → pedido, OC y clasificadores que le correspondían.
    const porFolio = new Map<
      number,
      { pedido: string; oc: string; centro: string; c1: string; c2: string; articulos: Set<string> }
    >();
    for (const r of rows) {
      for (const m of str(r[17]).matchAll(/PECD-(\d+)(?:\/OC-(\d+))?/g)) {
        const folio = Number(m[1]);
        const e = porFolio.get(folio) ?? {
          pedido: str(r[0]),
          oc: m[2] ?? "",
          centro: str(r[4]),
          c1: str(r[7]),
          c2: str(r[8]),
          articulos: new Set<string>(),
        };
        e.articulos.add(str(r[12]));
        porFolio.set(folio, e);
      }
    }

    const folios = Array.from(porFolio.keys()).sort((a, b) => a - b);
    const items: {
      folio: number;
      pedido: string;
      oc: string;
      centro: string;
      fecha: string;
      total: number | null;
      enDefontana: { clasificador1: string; clasificador2: string } | null;
      deberiaLlevar: { clasificador1: string; clasificador2: string };
      aCorregir: boolean;
      error?: string;
    }[] = [];
    // De 5 en 5 para no saturar a Defontana.
    for (let i = 0; i < folios.length; i += 5) {
      await Promise.all(
        folios.slice(i, i + 5).map(async (folio) => {
          const e = porFolio.get(folio)!;
          const debe = { clasificador1: codigo(e.c1), clasificador2: codigo(e.c2) };
          try {
            const d = await leerClasificadoresInventario("PE_CD", folio, 2026);
            const mal = (v: string, esperado: string) => esperado !== "" && !CODIGO_MAESTRO.test(v);
            items.push({
              folio,
              pedido: e.pedido,
              oc: e.oc,
              centro: e.centro,
              fecha: d?.fecha ?? "",
              total: d?.total ?? null,
              enDefontana: d ? { clasificador1: d.clasificador1, clasificador2: d.clasificador2 } : null,
              deberiaLlevar: debe,
              aCorregir: d
                ? mal(d.clasificador1, debe.clasificador1) || mal(d.clasificador2, debe.clasificador2)
                : false,
            });
          } catch (err) {
            items.push({
              folio,
              pedido: e.pedido,
              oc: e.oc,
              centro: e.centro,
              fecha: "",
              total: null,
              enDefontana: null,
              deberiaLlevar: debe,
              aCorregir: false,
              error: err instanceof Error ? err.message : "Error",
            });
          }
        })
      );
    }
    items.sort((a, b) => a.folio - b.folio);
    return NextResponse.json({
      ambiente: ambienteDefontana(),
      total: items.length,
      aCorregir: items.filter((x) => x.aCorregir).length,
      items,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Error desconocido";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
