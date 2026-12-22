import ConfigForm from "@/components/panel/ConfigForm";
import { getPanelContext } from "@/lib/panel-context";
import { redirect } from "next/navigation";

export default async function ConfiguracionPage() {
  const { barbershop, terms, isPremium } = await getPanelContext();

  if (!barbershop) {
    redirect("/login");
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-2xl font-light tracking-widest text-[#f3ece1] uppercase">
          Configuración
        </h1>
        <p className="text-[#a89e90] mt-2 font-sans font-light">
          Ajustes del motor y operativas de tu {terms.businessTypeName.toLowerCase()}.
        </p>
      </div>

      <ConfigForm initialData={barbershop} isPremium={isPremium} />
    </div>
  );
}
