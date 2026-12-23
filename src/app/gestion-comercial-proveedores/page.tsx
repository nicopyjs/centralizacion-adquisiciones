import { redirect } from "next/navigation";
import CambiarVistaAdmin from "@/components/CambiarVistaAdmin";
import LoginGestion from "@/components/LoginGestion";
import { getPerfil } from "@/lib/auth";
import { getGoogleEmail } from "@/lib/google-oauth";
import { perfilDeEmail } from "@/lib/usuarios";
import GestionComercialProveedoresPanel from "@/components/GestionComercialProveedoresPanel";

export const metadata = {
  title: "Gestión comercial proveedores | Centralización Adquisiciones",
};

export const dynamic = "force-dynamic";

export default async function GestionComercialProveedoresPage() {
  // Igual que Gestión de Pedidos: solo la sesión de Adquisiciones. Sin esto la página abría
  // igual, la API respondía 401 y el panel se recargaba en bucle.
  const perfil = await getPerfil();
  if (!perfil) {
    return (
      <div className="py-8">
        <LoginGestion />
      </div>
    );
  }
  if (perfil !== "adquisiciones" && perfil !== "proveedores") {
    const admin = (await perfilDeEmail(await getGoogleEmail()))?.admin ?? false;
    if (admin) return <CambiarVistaAdmin destino="adquisiciones" />;
    redirect("/mis-pedidos");
  }
  return (
    <div className="mx-auto w-full max-w-[1800px]">
      <header className="mb-4">
        <h1 className="text-xl font-extrabold tracking-tight text-primary">Gestión comercial proveedores</h1>
        <span aria-hidden className="mt-1 mb-1 block h-1 w-10 rounded-full bg-brand" />
        <p className="text-sm text-muted-foreground">
          Línea de crédito pactada con cada proveedor y cuánto se ha usado: OC sin consumir, facturas y cheques pendientes de pago.
        </p>
      </header>
      <GestionComercialProveedoresPanel />
    </div>
  );
}
