import { prisma } from "@/lib/prisma";
import { redirect } from "next/navigation";
import { pickValidPhone } from "@/lib/phone";

export const dynamic = "force-dynamic";

/**
 * Check-in dinámico (QR permanente).
 *
 * El QR impreso o en pantalla apunta SIEMPRE a:
 *   https://www.barberosplus.com/c/{barbershopId}
 *
 * Al escanear, esta página lee en tiempo real el código de caja ACTUAL
 * (dinámico, cambia con cada check-in) y el número de WhatsApp conectado,
 * y redirige a WhatsApp con el mensaje ya escrito:
 *   "Hola, mi código de caja es XXXX[. Me atendió Nombre]"
 *
 * Resultado: el QR es el mismo para siempre, el código cambia "adentro".
 */
export default async function CheckinRedirect({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ staff?: string }>;
}) {
  const { id } = await params;
  const { staff: staffId } = await searchParams;

  if (!id) {
    redirect("/");
  }

  const barbershop = await prisma.barbershop.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      currentBoxCode: true,
      whatsappConnected: true,
      whatsappNumber: true,
    },
  });

  if (!barbershop) {
    return (
      <div style={{ padding: "2rem", textAlign: "center", fontFamily: "system-ui" }}>
        <p>Barbería no encontrada</p>
      </div>
    );
  }

  const phone = pickValidPhone(barbershop.whatsappConnected, barbershop.whatsappNumber);
  if (!phone) {
    return (
      <div style={{ padding: "2rem", textAlign: "center", fontFamily: "system-ui" }}>
        <p>WhatsApp no disponible. Contacta al negocio.</p>
      </div>
    );
  }

  const code = barbershop.currentBoxCode || "0000";
  let message = `Hola, mi código de caja es ${code}`;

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
