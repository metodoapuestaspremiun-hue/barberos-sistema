import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getEvolutionInstanceDetails } from "@/lib/evolution";
import { pickValidPhone } from "@/lib/phone";
import { getTenantTerms } from "@/lib/tenant-dictionary";
import WebChat from "@/components/webchat/WebChat";

export const dynamic = "force-dynamic";

type CheckInPageProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
};

/**
 * Check-in por QR (URL permanente: /c/{barbershopId}[?staff={staffId}])
 *
 * - Si la instancia de Evolution del negocio está conectada ("open"):
 *   redirige directo a WhatsApp con el mensaje de check-in (flujo de siempre).
 * - Si está desconectada / caída / error:
 *   se queda en la web y muestra el chat de respaldo (mismo flujo que WhatsApp).
 */
export default async function CheckInPage({ params, searchParams }: CheckInPageProps) {
  const { id } = await params;
  const query = await searchParams;

  if (!id) {
    redirect("/");
  }

  const rawStaff = query.staff;
  const staffId =
    typeof rawStaff === "string"
      ? rawStaff
      : Array.isArray(rawStaff)
      ? rawStaff[0] || null
      : null;

  const barbershop = await prisma.barbershop.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      logoUrl: true,
      currentBoxCode: true,
      whatsappConnected: true,
      whatsappNumber: true,
      whatsappProvider: true,
      connectionStatus: true,
      evolutionInstance: true,
      vertical: true,
      customTerms: true,
    },
  });

  if (!barbershop) {
    redirect("/");
  }

  // Estado real: Evolution consulta su instancia; Zernio usa el estado guardado
  // (actualizado por webhooks/cron) para no tocar la instancia vieja de Evolution.
  let isWhatsAppOnline = false;
  let evolutionOwnerPhone: string | null = null;

  if (barbershop.whatsappProvider === "ZERNIO") {
    isWhatsAppOnline = barbershop.connectionStatus === "CONNECTED";
  } else {
    const details = await getEvolutionInstanceDetails(barbershop.evolutionInstance);
    evolutionOwnerPhone = details.ownerPhone;
    isWhatsAppOnline =
      details.state === "open" || details.state === "connected";
  }

  if (isWhatsAppOnline) {
    const phone = pickValidPhone(
      barbershop.whatsappConnected,
      evolutionOwnerPhone,
      barbershop.whatsappNumber
    );

    if (phone) {
      let message = `Hola, mi código de caja es ${barbershop.currentBoxCode}`;

      if (staffId) {
        const staff = await prisma.barberStaff.findFirst({
          where: { id: staffId, barbershopId: barbershop.id },
          select: { name: true },
        });
        if (staff) {
          message += `. Me atendió ${staff.name}`;
        }
      }

      redirect(`https://wa.me/${phone}?text=${encodeURIComponent(message)}`);
    }
  }

  const terms = getTenantTerms(barbershop.vertical, barbershop.customTerms);

  return (
    <>
      {/* Limpia sesiones viejas del chat web que hayan quedado atascadas */}
      <script
        dangerouslySetInnerHTML={{
          __html: `try{localStorage.removeItem("barberos:webchat:${barbershop.id}");localStorage.removeItem("barberos:webchat:v2:${barbershop.id}");localStorage.removeItem("barberos:webchat:v3:${barbershop.id}");}catch(e){}`,
        }}
      />
      <WebChat
        barbershopId={barbershop.id}
        barbershopName={barbershop.name}
        barbershopLogoUrl={barbershop.logoUrl || null}
        staffId={staffId}
        rewardUnitSingular={terms.rewardUnitSingular}
        rewardUnitPlural={terms.rewardUnitPlural}
      />
    </>
  );
}
