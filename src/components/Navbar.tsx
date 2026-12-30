"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

const TAB_GESTION = { href: "/gestion-pedidos", label: "Gestión de Pedidos" };
const TAB_KPIS = { href: "/kpis", label: "KPIs" };
const TAB_MIS_PEDIDOS = { href: "/mis-pedidos", label: "Pedidos del Área" };
const TAB_USUARIOS = { href: "/usuarios", label: "Usuarios" };
const TAB_PROVEEDORES = { href: "/gestion-comercial-proveedores", label: "Gestión comercial proveedores" };
const TAB_APROBACION_OC = { href: "/aprobacion-oc", label: "Aprobación OC" };
const TABS_BASE = [
  { href: "/enviar-pedido", label: "Enviar Pedido" },
  { href: "/materiales-menores", label: "Materiales Menores" },
];

export default function Navbar() {
  const pathname = usePathname();
  // Solo la sección: abrir un pedido (/mis-pedidos/<folio>) no vuelve a pedir los avisos.
  const seccion = pathname.split("/")[1];
  // Cada perfil ve solo su sección; sin sesión aparecen ambas.
  const [perfil, setPerfil] = useState<string | null>(null);
  const [admin, setAdmin] = useState(false);
  const [aprobadorOC, setAprobadorOC] = useState(false);
  // Sin cuenta @nebchile.cl (maestros): solo ven Materiales Menores.
  const [anonimo, setAnonimo] = useState(false);
  // Pedidos de maestros esperando la aprobación de este supervisor.
  const [porAprobar, setPorAprobar] = useState(0);
  useEffect(() => {
    let cancelado = false;
    fetch("/api/auth/me", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelado) return;
        setPerfil(d?.perfil ?? null);
        setAdmin(Boolean(d?.admin));
        setAprobadorOC(Boolean(d?.aprobadorOC));
        setAnonimo(Boolean(d) && !d.googleEmail);
        if (d?.perfil && d.perfil !== "adquisiciones" && d.perfil !== "proveedores") {
          fetch("/api/pedidos/aprobacion?contar=1", { cache: "no-store" })
            .then((r) => (r.ok ? r.json() : null))
            .then((c) => {
              if (!cancelado) setPorAprobar(c?.pendientes ?? 0);
            })
            .catch(() => {});
        } else {
          setPorAprobar(0);
        }
      })
      .catch(() => {});
    return () => {
      cancelado = true;
    };
  }, [seccion]);
  // OC esperando aprobación (solo para quienes pueden verlas): insignia en «Aprobación».
  const [ocPorAprobar, setOcPorAprobar] = useState(0);
  useEffect(() => {
    if (!aprobadorOC) return;
    let cancelado = false;
    const cargar = () =>
      fetch("/api/oc-aprobacion?contar=1", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((c) => {
          if (!cancelado && c) setOcPorAprobar(c.pendientes ?? 0);
        })
        .catch(() => {});
    cargar();
    const t = setInterval(cargar, 120_000);
    return () => {
      cancelado = true;
      clearInterval(t);
    };
  }, [aprobadorOC, seccion]);
  // Campanita: avisos personales (p. ej. «se aprobó tu OC»).
  type Aviso = { id: string; texto: string; ts: number; href?: string; leida: boolean };
  const [avisos, setAvisos] = useState<Aviso[]>([]);
  const [campanaAbierta, setCampanaAbierta] = useState(false);
  useEffect(() => {
    if (anonimo) return;
    let cancelado = false;
    fetch("/api/notificaciones", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelado) setAvisos(d?.notificaciones ?? []);
      })
      .catch(() => {});
    return () => {
      cancelado = true;
    };
  }, [seccion, anonimo]);
  const sinLeer = avisos.filter((a) => !a.leida).length;
  const alternarCampana = () => {
    const abrir = !campanaAbierta;
    setCampanaAbierta(abrir);
    if (!abrir && sinLeer > 0) {
      setAvisos((l) => l.map((a) => ({ ...a, leida: true })));
      fetch("/api/notificaciones", { method: "POST" }).catch(() => {});
    }
  };
  const TABS = anonimo
    ? [TABS_BASE[1]]
    : [
        ...TABS_BASE,
        ...(perfil === null
          ? [TAB_GESTION, TAB_MIS_PEDIDOS]
          : admin
            ? [TAB_GESTION, TAB_KPIS, TAB_PROVEEDORES, TAB_MIS_PEDIDOS, TAB_USUARIOS]
            : perfil === "proveedores"
              ? [TAB_PROVEEDORES]
              : perfil === "adquisiciones"
              ? [TAB_GESTION, TAB_KPIS, TAB_PROVEEDORES]
              : [TAB_MIS_PEDIDOS]),
        ...(aprobadorOC ? [TAB_APROBACION_OC] : []),
      ];
  // Gestión de Pedidos usa todo el ancho; el navbar acompaña ese mismo ancho.
  const ancho =
    pathname.startsWith("/gestion-pedidos") || pathname.startsWith("/kpis") || pathname.startsWith("/gestion-comercial-proveedores")
      ? "max-w-[1800px]"
      : "max-w-[1440px]";

  return (
    <header className="sticky top-0 z-40 border-b border-border border-t-[3px] border-t-brand bg-card/95 backdrop-blur supports-[backdrop-filter]:bg-card/80">
      <div
        className={`mx-auto flex ${ancho} flex-wrap items-center justify-between gap-x-3 px-4 sm:flex-nowrap sm:justify-start sm:gap-8 sm:px-6 lg:px-8`}
      >
        <Link
          href="/"
          className="flex shrink-0 items-center gap-3 py-2 text-sm sm:py-3 font-extrabold tracking-tight text-primary"
        >
          <Image
            src="/neb-logo.jpg"
            alt="NEB Chile"
            width={1280}
            height={568}
            priority
            className="h-8 w-auto"
          />
          <span aria-hidden className="hidden h-6 w-px bg-border sm:block" />
          <span className="hidden sm:inline">Centralización Adquisiciones</span>
          <span className="sr-only sm:hidden">Adquisiciones</span>
        </Link>

        {!pathname.startsWith("/acceso") && (
          <nav
            className="-mx-4 flex w-[calc(100%+2rem)] items-center overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden border-t border-border px-2 sm:mx-0 sm:w-auto sm:border-t-0 sm:px-0 sm:gap-1"
            aria-label="Secciones"
          >
            {TABS.map((tab) => {
              const active =
                pathname === tab.href || pathname.startsWith(tab.href + "/");
              return (
                <Link
                  key={tab.href}
                  href={tab.href}
                  aria-current={active ? "page" : undefined}
                  className={`-mb-px whitespace-nowrap border-b-[3px] px-3 py-3 text-[13px] sm:py-4 font-semibold transition-colors sm:px-3 sm:text-sm ${
                    active
                      ? "border-brand text-primary"
                      : "border-transparent text-muted-foreground hover:border-border hover:text-primary"
                  }`}
                >
                  {tab.label}
                  {tab.href === TAB_APROBACION_OC.href && ocPorAprobar > 0 && (
                    <span
                      className="ml-1.5 rounded-full bg-warning px-1.5 py-0.5 text-[11px] font-bold text-accent-foreground"
                      title="OC por aprobar"
                    >
                      {ocPorAprobar}
                    </span>
                  )}
                  {tab.href === TAB_MIS_PEDIDOS.href && porAprobar > 0 && (
                    <span
                      className="ml-1.5 rounded-full bg-warning px-1.5 py-0.5 text-[11px] font-bold text-accent-foreground"
                      title="Pedidos por aprobar"
                    >
                      {porAprobar}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>
        )}

        {!pathname.startsWith("/acceso") && !anonimo && perfil !== null && (
          <div className="relative ml-auto hidden shrink-0 sm:block">
            <button
              type="button"
              onClick={alternarCampana}
              aria-label="Avisos"
              aria-expanded={campanaAbierta}
              className="relative rounded-md p-2 text-muted-foreground hover:text-primary"
            >
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
                <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
              </svg>
              {sinLeer > 0 && (
                <span className="absolute -right-0.5 -top-0.5 rounded-full bg-warning px-1.5 text-[11px] font-bold text-accent-foreground">
                  {sinLeer}
                </span>
              )}
            </button>
            {campanaAbierta && (
              <div className="absolute right-0 top-full z-50 mt-1 w-80 rounded-lg border border-border bg-card p-1 shadow-lg">
                {avisos.length === 0 && (
                  <p className="px-3 py-2 text-sm text-muted-foreground">No tienes avisos nuevos.</p>
                )}
                {avisos.slice(0, 10).map((a) => {
                  const contenido = (
                    <>
                      <span className="block text-sm text-foreground">{a.texto}</span>
                      <span className="block text-xs text-muted-foreground">
                        {new Date(a.ts).toLocaleString("es-CL", { dateStyle: "short", timeStyle: "short" })}
                      </span>
                    </>
                  );
                  const clase = `block rounded-md px-3 py-2 hover:bg-muted ${a.leida ? "" : "bg-warning/10"}`;
                  return a.href ? (
                    <Link key={a.id} href={a.href} onClick={alternarCampana} className={clase}>
                      {contenido}
                    </Link>
                  ) : (
                    <div key={a.id} className={clase}>
                      {contenido}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </header>
  );
}
