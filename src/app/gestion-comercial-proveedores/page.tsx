import GestionComercialProveedoresPanel from "@/components/GestionComercialProveedoresPanel";

export const metadata = {
  title: "Gestión comercial proveedores | Centralización Adquisiciones",
};

export const dynamic = "force-dynamic";

export default function GestionComercialProveedoresPage() {
  return (
    <div className="mx-auto w-full max-w-[1440px]">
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
