import { notFound } from "next/navigation";
import { AREAS, areaLabel } from "@/lib/auth";
import { getGoogleEmail } from "@/lib/google-oauth";
import { articulosSheetId, readRange } from "@/lib/google-sheets";
import { listaUsuarios, normNombre, perfilDeEmail } from "@/lib/usuarios";

export const metadata = {
  title: "Usuarios | Centralización Adquisiciones",
};

// Depende de la cuenta Google conectada: nunca se sirve prerenderizada.
export const dynamic = "force-dynamic";

const PERFIL_LABEL = {
  admin: "Admin",
  adquisiciones: "Adquisiciones",
  supervisor: "Supervisor",
} as const;

/**
 * Lista de cuentas con acceso y qué ve cada una. Solo para el admin (cualquier otra
 * cuenta recibe un 404). Es de solo lectura: la lista vive en `src/lib/usuarios.ts`.
 */
export default async function UsuariosPage() {
  const email = await getGoogleEmail();
  if (!perfilDeEmail(email)?.admin) notFound();

  const usuarios = listaUsuarios();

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

  // Solicitantes que piden pero no están asociados a ninguna cuenta con vista «propios».
  const reconocidos = new Set(usuarios.flatMap((u) => u.nombres.map(normNombre)));
  const sinCuenta = [...porSolicitante.values()]
    .filter((s) => s.nombre && !reconocidos.has(normNombre(s.nombre)))
    .sort((a, b) => b.n - a.n);

  const th = "px-3 py-2 text-left text-[11px] font-bold uppercase tracking-wide text-muted-foreground";
  const td = "px-3 py-2 align-top";

  return (
    <div className="mx-auto w-full max-w-[1200px]">
      <header className="mb-5">
        <h1 className="text-2xl font-extrabold tracking-tight text-primary">Usuarios</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Cuentas con acceso a la app y qué pedidos ve cada una. Solo lectura: la lista está en{" "}
          <code className="rounded bg-muted px-1 py-0.5 text-xs">src/lib/usuarios.ts</code>; para cambiarla hay
          que editar ese archivo y desplegar.
        </p>
      </header>

      <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-sm">
        <table className="w-full min-w-[860px] text-sm">
          <thead className="bg-muted/60">
            <tr>
              <th className={th}>Correo</th>
              <th className={th}>Perfil</th>
              <th className={th}>Áreas</th>
              <th className={th}>Qué ve</th>
              <th className={th}>Nombre en los pedidos</th>
              <th className={`${th} text-right`}>Pedidos</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {usuarios.map((u) => {
              const pedidos =
                u.ve === "propios"
                  ? u.nombres.reduce((a, n) => a + pedidosDe(n), 0)
                  : u.ve === "area"
                    ? u.areas.reduce((a, ar) => a + (porArea.get(normNombre(areaLabel(ar))) ?? 0), 0)
                    : vistos.size;
              const sinCoincidencia = u.ve === "propios" && pedidos === 0;
              return (
                <tr key={u.email}>
                  <td className={`${td} font-semibold`}>{u.email}</td>
                  <td className={td}>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                        u.perfil === "supervisor"
                          ? "bg-accent/10 text-accent"
                          : "bg-success-surface text-success"
                      }`}
                    >
                      {PERFIL_LABEL[u.perfil]}
                    </span>
                  </td>
                  <td className={td}>
                    {u.perfil === "admin"
                      ? "Todas"
                      : u.areas.length
                        ? u.areas.map((a) => areaLabel(a)).join(", ")
                        : "—"}
                  </td>
                  <td className={td}>
                    {u.ve === "todo"
                      ? "Todos los pedidos"
                      : u.ve === "area"
                        ? "Todo su área"
                        : "Solo los suyos"}
                  </td>
                  <td className={td}>
                    {u.nombres.length ? (
                      u.nombres.map((n) => <span key={n} className="block">{n}</span>)
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className={`${td} text-right tabular-nums`}>
                    {pedidos}
                    {sinCoincidencia && (
                      <span
                        title="Ningún pedido tiene este nombre: puede estar mal escrito en la lista o la persona aún no ha pedido"
                        className="ml-1.5 rounded-full bg-warning-surface px-1.5 py-0.5 text-[11px] font-bold text-warning"
                      >
                        ⚠ sin pedidos
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <h2 className="mb-2 mt-8 text-base font-extrabold text-primary">
        Solicitantes que piden y no están asociados a una cuenta
      </h2>
      <p className="mb-3 text-sm text-muted-foreground">
        Nombres de la columna Solicitante de la hoja de pedidos que no figuran en la lista de arriba (maestros,
        personas sin cuenta o nombres escritos distinto). Sirve para completar{" "}
        <code className="rounded bg-muted px-1 py-0.5 text-xs">usuarios.ts</code>.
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
