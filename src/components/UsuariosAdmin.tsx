"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

type Area = "refacciones" | "servicio-tecnico" | "instalaciones" | "transicion-postventa";

export type UsuarioUI = {
  email: string;
  perfil: "admin" | "adquisiciones" | "proveedores" | "supervisor";
  areas: Area[];
  ve: "todo" | "area" | "propios";
  nombres: string[];
  fijo: boolean;
  /** Áreas cuyas OC ve en la pestaña «Aprobación OC» (y aprueba, salvo `soloVer`). */
  aprueba: (Area | "otras")[];
  soloVer: boolean;
  /** Pedidos que encontró la app para esta cuenta (según lo que ve). */
  pedidos: number;
};

type Borrador = {
  /** "" = cuenta nueva. */
  original: string;
  email: string;
  perfil: "adquisiciones" | "proveedores" | "supervisor";
  areas: Area[];
  ve: "area" | "propios";
  nombres: string[];
  aprueba: (Area | "otras")[];
  soloVer: boolean;
};

const PERFIL_LABEL = { admin: "Admin", adquisiciones: "Adquisiciones", proveedores: "Solo proveedores", supervisor: "Supervisor" } as const;
const VE_LABEL = { todo: "Todos los pedidos", area: "Todo su área", propios: "Solo los suyos" } as const;

const th = "px-3 py-2 text-left text-[11px] font-bold uppercase tracking-wide text-muted-foreground";
const td = "px-3 py-2 align-top";
const campo =
  "h-9 w-full rounded-lg border border-border bg-card px-2 text-sm outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/40";
const botonAcento =
  "inline-flex h-9 items-center rounded-lg bg-accent px-3 text-sm font-bold text-accent-foreground shadow-sm hover:bg-accent-hover disabled:opacity-50";
const botonSuave =
  "inline-flex h-9 items-center rounded-lg border border-border bg-card px-3 text-sm font-semibold text-primary hover:bg-muted disabled:opacity-50";

/** Lista de cuentas con acceso: se agregan, editan y quitan desde aquí (solo admin). */
export default function UsuariosAdmin({
  usuarios,
  areas,
  nombresSugeridos,
}: {
  usuarios: UsuarioUI[];
  areas: { id: Area; label: string }[];
  nombresSugeridos: string[];
}) {
  const router = useRouter();
  const [borrador, setBorrador] = useState<Borrador | null>(null);
  const [nombreNuevo, setNombreNuevo] = useState("");
  const [confirmando, setConfirmando] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [trabajando, setTrabajando] = useState(false);

  const areaLabel = (a: Area) => areas.find((x) => x.id === a)?.label ?? a;

  const opcionesAprueba: { id: Area | "otras"; label: string }[] = [
    ...areas,
    { id: "otras", label: "Otras (generales)" },
  ];

  function nuevo() {
    setError(null);
    setAviso(null);
    setConfirmando(null);
    setNombreNuevo("");
    setBorrador({ original: "", email: "", perfil: "supervisor", areas: [], ve: "propios", nombres: [], aprueba: [], soloVer: false });
  }

  function editar(u: UsuarioUI) {
    setError(null);
    setAviso(null);
    setConfirmando(null);
    setNombreNuevo("");
    setBorrador({
      original: u.email,
      email: u.email,
      perfil: u.perfil === "adquisiciones" || u.perfil === "proveedores" ? u.perfil : "supervisor",
      areas: u.areas,
      ve: u.ve === "propios" ? "propios" : "area",
      nombres: u.nombres,
      aprueba: u.aprueba,
      soloVer: u.soloVer,
    });
  }

  function agregarNombre() {
    const n = nombreNuevo.replace(/\s+/g, " ").trim();
    if (!n || !borrador) return;
    if (!borrador.nombres.includes(n)) setBorrador({ ...borrador, nombres: [...borrador.nombres, n] });
    setNombreNuevo("");
  }

  async function enviar(cuerpo: Record<string, unknown>, ok: string) {
    setTrabajando(true);
    setError(null);
    try {
      const res = await fetch("/api/usuarios", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(cuerpo),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "No se pudo guardar.");
      setAviso(ok);
      setBorrador(null);
      setConfirmando(null);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error de red.");
    } finally {
      setTrabajando(false);
    }
  }

  function guardar() {
    if (!borrador) return;
    // Si se (re)agrega el nombre que quedó escrito sin pulsar «Agregar», se incluye.
    const pendiente = nombreNuevo.replace(/\s+/g, " ").trim();
    const nombres =
      pendiente && !borrador.nombres.includes(pendiente) ? [...borrador.nombres, pendiente] : borrador.nombres;
    void enviar(
      { accion: "guardar", email: borrador.email, perfil: borrador.perfil, areas: borrador.areas, ve: borrador.ve, nombres, aprueba: borrador.aprueba, soloVer: borrador.soloVer },
      borrador.original ? "Cambios guardados." : "Usuario agregado."
    );
  }

  function celdasEdicion(b: Borrador) {
    const esSup = b.perfil === "supervisor";
    return (
      <>
        <td className={td}>
          {b.original ? (
            <span className="font-semibold">{b.email}</span>
          ) : (
            <input
              type="text"
              autoFocus
              value={b.email}
              onChange={(e) => setBorrador({ ...b, email: e.target.value })}
              placeholder="usuario@nebchile.cl"
              className={campo}
            />
          )}
        </td>
        <td className={td}>
          <select
            value={b.perfil}
            onChange={(e) => setBorrador({ ...b, perfil: e.target.value as Borrador["perfil"] })}
            className={campo}
          >
            <option value="supervisor">Supervisor</option>
            <option value="adquisiciones">Adquisiciones</option>
            <option value="proveedores">Solo proveedores (Gestión comercial)</option>
          </select>
        </td>
        <td className={td}>
          {esSup ? (
            <div className="space-y-1">
              {areas.map((a) => (
                <label key={a.id} className="flex items-center gap-1.5 text-xs">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-accent"
                    checked={b.areas.includes(a.id)}
                    onChange={() =>
                      setBorrador({
                        ...b,
                        areas: b.areas.includes(a.id) ? b.areas.filter((x) => x !== a.id) : [...b.areas, a.id],
                      })
                    }
                  />
                  {a.label}
                </label>
              ))}
            </div>
          ) : (
            "—"
          )}
        </td>
        <td className={td}>
          {esSup ? (
            <select
              value={b.ve}
              onChange={(e) => setBorrador({ ...b, ve: e.target.value as Borrador["ve"] })}
              className={campo}
            >
              <option value="propios">Solo los suyos</option>
              <option value="area">Todo su área</option>
            </select>
          ) : (
            "Todos los pedidos"
          )}
        </td>
        <td className={td}>
          {esSup && b.ve === "propios" ? (
            <div className="space-y-1.5">
              {b.nombres.map((n) => (
                <span key={n} className="mr-1 inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs">
                  {n}
                  <button
                    type="button"
                    aria-label={`Quitar ${n}`}
                    onClick={() => setBorrador({ ...b, nombres: b.nombres.filter((x) => x !== n) })}
                    className="font-bold text-muted-foreground hover:text-destructive"
                  >
                    ✕
                  </button>
                </span>
              ))}
              <div className="flex gap-1">
                <input
                  type="text"
                  list="nombres-sugeridos"
                  value={nombreNuevo}
                  onChange={(e) => setNombreNuevo(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      agregarNombre();
                    }
                  }}
                  placeholder="Nombre como en los pedidos"
                  className={campo}
                />
                <button type="button" onClick={agregarNombre} className={botonSuave}>
                  +
                </button>
              </div>
            </div>
          ) : (
            <span className="text-muted-foreground">—</span>
          )}
        </td>
        <td className={td}>
          <div className="space-y-1">
            {opcionesAprueba.map((a) => (
              <label key={a.id} className="flex items-center gap-1.5 text-xs">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-accent"
                  checked={b.aprueba.includes(a.id)}
                  onChange={() =>
                    setBorrador({
                      ...b,
                      aprueba: b.aprueba.includes(a.id)
                        ? b.aprueba.filter((x) => x !== a.id)
                        : [...b.aprueba, a.id],
                    })
                  }
                />
                {a.label}
              </label>
            ))}
            <label className="mt-1 flex items-center gap-1.5 border-t border-border pt-1.5 text-xs font-bold">
              <input
                type="checkbox"
                className="h-4 w-4 accent-accent"
                checked={b.soloVer}
                onChange={() => setBorrador({ ...b, soloVer: !b.soloVer })}
              />
              Solo ver (no aprueba)
            </label>
          </div>
        </td>
        <td className={`${td} text-right text-muted-foreground`}>—</td>
        <td className={`${td} whitespace-nowrap text-right`}>
          <button type="button" onClick={guardar} disabled={trabajando} className={botonAcento}>
            {trabajando ? "Guardando…" : "Guardar"}
          </button>{" "}
          <button type="button" onClick={() => setBorrador(null)} disabled={trabajando} className={botonSuave}>
            Cancelar
          </button>
        </td>
      </>
    );
  }

  return (
    <div>
      <datalist id="nombres-sugeridos">
        {nombresSugeridos.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>

      <div className="mb-3 flex flex-wrap items-center gap-3">
        <button type="button" onClick={nuevo} disabled={borrador !== null} className={botonAcento}>
          + Agregar usuario
        </button>
        {aviso && <span className="text-sm font-semibold text-success">{aviso} Vale en unos 15 segundos.</span>}
        {error && (
          <span role="alert" className="text-sm font-semibold text-destructive">
            {error}
          </span>
        )}
      </div>

      <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-sm">
        <table className="w-full min-w-[1120px] text-sm">
          <thead className="bg-muted/60">
            <tr>
              <th className={th}>Correo</th>
              <th className={th}>Perfil</th>
              <th className={th}>Áreas</th>
              <th className={th}>Qué ve</th>
              <th className={th}>Nombre en los pedidos</th>
              <th className={th}>Aprobación OC</th>
              <th className={`${th} text-right`}>Pedidos</th>
              <th className={`${th} text-right`}>Acciones</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {borrador && borrador.original === "" && <tr className="bg-accent/5">{celdasEdicion(borrador)}</tr>}
            {usuarios.map((u) => {
              if (borrador && borrador.original === u.email) {
                return (
                  <tr key={u.email} className="bg-accent/5">
                    {celdasEdicion(borrador)}
                  </tr>
                );
              }
              const sinCoincidencia = u.ve === "propios" && u.pedidos === 0;
              return (
                <tr key={u.email}>
                  <td className={`${td} font-semibold`}>{u.email}</td>
                  <td className={td}>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                        u.perfil === "supervisor" ? "bg-accent/10 text-accent" : "bg-success-surface text-success"
                      }`}
                    >
                      {PERFIL_LABEL[u.perfil]}
                    </span>
                  </td>
                  <td className={td}>
                    {u.perfil === "admin" ? "Todas" : u.areas.length ? u.areas.map(areaLabel).join(", ") : "—"}
                  </td>
                  <td className={td}>{VE_LABEL[u.ve]}</td>
                  <td className={td}>
                    {u.nombres.length ? (
                      u.nombres.map((n) => (
                        <span key={n} className="block">
                          {n}
                        </span>
                      ))
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className={td}>
                    {u.perfil === "admin" ? (
                      "Todas"
                    ) : u.aprueba.length ? (
                      [
                        <span key="modo" className="block text-[11px] font-bold uppercase text-muted-foreground">
                          {u.soloVer ? "Solo ve" : "Aprueba"}
                        </span>,
                        ...opcionesAprueba
                        .filter((a) => u.aprueba.includes(a.id))
                        .map((a) => (
                          <span key={a.id} className="block">
                            {a.label}
                          </span>
                        )),
                      ]
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className={`${td} text-right tabular-nums`}>
                    {u.pedidos}
                    {sinCoincidencia && (
                      <span
                        title="Ningún pedido tiene este nombre: puede estar mal escrito o la persona aún no ha pedido"
                        className="ml-1.5 rounded-full bg-warning-surface px-1.5 py-0.5 text-[11px] font-bold text-warning"
                      >
                        ⚠ sin pedidos
                      </span>
                    )}
                  </td>
                  <td className={`${td} whitespace-nowrap text-right`}>
                    {u.fijo ? (
                      <span className="text-xs text-muted-foreground">Fija en el código</span>
                    ) : confirmando === u.email ? (
                      <>
                        <span className="mr-2 text-xs font-semibold text-destructive">¿Quitar el acceso?</span>
                        <button
                          type="button"
                          disabled={trabajando}
                          onClick={() => void enviar({ accion: "eliminar", email: u.email }, "Usuario eliminado.")}
                          className="inline-flex h-9 items-center rounded-lg bg-destructive px-3 text-sm font-bold text-white disabled:opacity-50"
                        >
                          Sí, quitar
                        </button>{" "}
                        <button type="button" onClick={() => setConfirmando(null)} className={botonSuave}>
                          No
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => editar(u)}
                          disabled={borrador !== null}
                          className={botonSuave}
                        >
                          Editar
                        </button>{" "}
                        <button
                          type="button"
                          onClick={() => {
                            setError(null);
                            setAviso(null);
                            setConfirmando(u.email);
                          }}
                          disabled={borrador !== null}
                          className="inline-flex h-9 items-center rounded-lg px-3 text-sm font-semibold text-destructive hover:bg-destructive/5 disabled:opacity-50"
                        >
                          Quitar
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
