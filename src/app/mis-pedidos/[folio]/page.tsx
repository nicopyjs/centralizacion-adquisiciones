import MisPedidosPage from "../page";

// Depende de la cookie de sesión, así que nunca se sirve prerenderizada.
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ folio: string }> }) {
  const { folio } = await params;
  return { title: `${decodeURIComponent(folio).toUpperCase()} | Centralización Adquisiciones` };
}

/** Link directo a un pedido: /mis-pedidos/RCT-113 lo abre en Pedidos del Área. */
export default async function PedidoPage({
  params,
  searchParams,
}: {
  params: Promise<{ folio: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { folio } = await params;
  return (
    <MisPedidosPage
      searchParams={searchParams}
      pedidoAbierto={decodeURIComponent(folio).trim().toUpperCase()}
    />
  );
}
