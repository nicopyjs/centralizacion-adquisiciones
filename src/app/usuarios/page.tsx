import { notFound } from "next/navigation";
import UsuariosAdmin from "@/components/UsuariosAdmin";
import { leerAprobadores, leerSoloVer } from "@/lib/aprobadores-oc";
import { AREAS, areaLabel } from "@/lib/auth";
import { getGoogleEmail } from "@/lib/google-oauth";
import { articulosSheetId, readRange } from "@/lib/google-sheets";
import { listaUsuarios, normNombre, perfilDeEmail } from "@/lib/usuarios";

export const metadata = {
  title: "Usuarios | Centralización Adquisiciones",
};

// Depende de la cuenta Google conectada: nunca se sirve prerenderizada.
export const dynamic = "force-dynamic";

/**
 * Administración de cuentas: quién entra a la app, a qué áreas y qué pedidos ve cada una.
 * Solo para el admin (cualquier otra cuenta recibe un 404).
 */
export default async function UsuariosPage() {
  const email = await getGoogleEmail();
  if (!(await perfilDeEmail(email))?.admin) notFound();

  const usuarios = await listaUsuarios();
  const aprobadores = await leerAprobadores();
  const soloVer = await leerSoloVer();

  // Pedidos por solicitante y área (un pedido = un folio, aunque tenga muchas líneas).
  const filas = await readRange(articulosSheetId(), "Pedidos!A2:D").catch(() => [] as string[][]);
  const vistos = new Set<string>();
  const porSolicitante = new Map<string, { nombre: string; area: string; n: number }>();
  const porArea = new Map<string, number>();
  for (const r of filas) {
    const folio = (r[0] ?? "").trim();
    if (!folio || vistos.has(folio)) continue;
    vistos.add(folio);
    const nombre = (r[2] ?? "").replace(/\s+/g, " ").trim();
    const area = (r[3] ?? "").trim();
    const clave = `${normNombre(nombre)}|${normNombre(area)}`;
    const previo = porSolicitante.get(clave);
    porSolicitante.set(clave, { nombre, area, n: (previo?.n ?? 0) + 1 });
    porArea.set(normNombre(area), (porArea.get(normNombre(area)) ?? 0) + 1);
  }
  const pedidosDe = (nombre: string) =>
    [...porSolicitante.values()].filter((s) => normNombre(s.nombre) === normNombre(nombre)).reduce((a, s) => a + s.n, 0);

  const conPedidos = usuarios.map((u) => ({
    ...u,
    aprueba: aprobadores[u.email] ?? [],
    soloVer: soloVer.includes(u.email),
    pedidos:
      u.ve === "propios"
        ? u.nombres.reduce((a, n) => a + pedidosDe(n), 0)
        : u.ve === "area"
          ? u.areas.reduce((a, ar) => a + (porArea.get(normNombre(areaLabel(ar))) ?? 0), 0)
          : vistos.size,
  }));

  // Solicitantes que piden pero no están asociados a ninguna cuenta con vista «propios».
  const reconocidos = new Set(usuarios.flatMap((u) => u.nombres.map(normNombre)));
  const sinCuenta = [...porSolicitante.values()]
    .filter((s) => s.nombre && !reconocidos.has(normNombre(s.nombre)))
    .sort((a, b) => b.n - a.n);
  const nombresSugeridos = Array.from(new Set([...porSolicitante.values()].map((s) => s.nombre).filter(Boolean))).sort(
    (a, b) => a.localeCompare(b, "es")
  );

  const th = "px-3 py-2 text-left text-[11px] font-bold uppercase tracking-wide text-muted-foreground";
  const td = "px-3 py-2 align-top";

  return (
    <div className="mx-auto w-full max-w-[1360px]">
      <header className="mb-5">
        <h1 className="text-2xl font-extrabold tracking-tight text-primary">Usuarios</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Quién entra a la app, a qué áreas, qué pedidos ve cada cuenta y las OC de qué áreas puede aprobar o solo ver. Los cambios valen en unos 15 segundos; si
          quitas a alguien o le quitas un área, pierde el acceso aunque tenga la sesión abierta. Tu cuenta (admin)
          está fija en el código.
        </p>
      </header>

      <UsuariosAdmin
        usuarios={conPedidos}
        areas={AREAS.map((a) => ({ id: a.id, label: a.label }))}
        nombresSugeridos={nombresSugeridos}
      />

      <h2 className="mb-2 mt-8 text-base font-extrabold text-primary">
        Solicitantes que piden y no están asociados a una cuenta
      </h2>
      <p className="mb-3 text-sm text-muted-foreground">
        Nombres de la columna Solicitante de la hoja de pedidos que no figuran en la lista de arriba (maestros,
        personas sin cuenta o nombres escritos distinto). Sirve para completar el «Nombre en los pedidos» de un
        supervisor.
      </p>
      <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-sm">
        <table className="w-full min-w-[520px] text-sm">
          <thead className="bg-muted/60">
            <tr>
              <th className={th}>Solicitante</th>
              <th className={th}>Área del pedido</th>
              <th className={`${th} text-right`}>Pedidos</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {sinCuenta.length === 0 ? (
              <tr>
                <td className={td} colSpan={3}>
                  Todos los solicitantes están asociados a una cuenta.
                </td>
              </tr>
            ) : (
              sinCuenta.map((s) => (
                <tr key={`${s.nombre}|${s.area}`}>
                  <td className={`${td} font-semibold`}>{s.nombre}</td>
                  <td className={td}>
                    {AREAS.find((a) => normNombre(a.label) === normNombre(s.area))?.label ?? (s.area || "—")}
                  </td>
                  <td className={`${td} text-right tabular-nums`}>{s.n}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
