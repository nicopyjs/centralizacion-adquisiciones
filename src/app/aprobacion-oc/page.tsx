import AprobacionOCPanel from "@/components/AprobacionOCPanel";
import OCAnuladas from "@/components/OCAnuladas";
import TodasLasConsultas from "@/components/TodasLasConsultas";

export const metadata = {
  title: "Aprobación OC | Centralización Adquisiciones",
};

export const dynamic = "force-dynamic";

export default function AprobacionOCPage() {
  return (
    <div className="mx-auto w-full max-w-[1100px]">
      <header className="mb-4">
        <h1 className="text-xl font-extrabold tracking-tight text-primary">Aprobación de OC</h1>
        <span aria-hidden className="mt-1 mb-1 block h-1 w-10 rounded-full bg-brand" />
        <p className="text-sm text-muted-foreground">
          Órdenes de compra en estado «Ingresado» de Defontana (últimos 90 días) que esperan aprobación.
        </p>
      </header>
      <AprobacionOCPanel />
      <OCAnuladas />
      <TodasLasConsultas />
    </div>
  );
}
