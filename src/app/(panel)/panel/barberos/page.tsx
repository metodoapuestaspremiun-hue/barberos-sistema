import { verifySession } from "@/lib/dal";
import { prisma } from "@/lib/prisma";
import { headers } from "next/headers";
import PanelHero from "@/components/redesign/PanelHero";
import MetricTile from "@/components/redesign/MetricTile";
import BarberosView from "@/components/panel/BarberosView";
import { getTenantTerms } from "@/lib/tenant-dictionary";
import { getEvolutionInstanceDetails } from "@/lib/evolution";
import { sanitizePhone } from "@/lib/phone";

export default async function BarberosPage() {
  const session = await verifySession();
  const barbershopId = session.barbershopId;

  // URL pública para el link fijo del QR (/checkin/<barbería>)
  const headersList = await headers();
  const host = headersList.get("host") || "www.barberosplus.com";
  const protocol = headersList.get("x-forwarded-proto") || "https";
  const checkinBaseUrl = `${protocol}://${host}`;

  const barbershop = await prisma.barbershop.findUnique({
    where: { id: barbershopId },
    select: { id: true, evolutionInstance: true, whatsappNumber: true, whatsappConnected: true, currentBoxCode: true, name: true, vertical: true, customTerms: true },
  });

  // Sincronización dinámica: Si hay instancia en Evolution, verificar el número actualmente conectado (ownerJid)
  // OJO: nunca usar valores inválidos (Evolution puede mandar códigos HTTP como 401/428
  // en el campo del número). Si no hay un teléfono válido, caemos al número registrado.
  if (barbershop?.evolutionInstance) {
    try {
      const details = await getEvolutionInstanceDetails(barbershop.evolutionInstance);
      const ownerPhone = sanitizePhone(details.ownerPhone);
      if (ownerPhone && ownerPhone !== barbershop.whatsappConnected) {
        // Sincronizar en DB de forma asíncrona en background
        prisma.barbershop
          .update({
            where: { id: barbershop.id },
            data: { whatsappConnected: ownerPhone },
          })
          .catch(console.error);
      }
    } catch {
      // Usar el que ya tiene en DB si falla la llamada
    }
  }

  const terms = getTenantTerms(barbershop?.vertical, barbershop?.customTerms);

  const staff = await prisma.barberStaff.findMany({
    where: { barbershopId },
    orderBy: { name: "asc" },
  });

  const customers = await prisma.barberCustomer.findMany({
    where: { barbershopId },
    select: { id: true, name: true, whatsapp: true },
  });
  const customerMap = new Map(customers.map((c) => [c.id, c]));
  const customerIds = customers.map((c) => c.id);

  const visits = await prisma.barberVisit.findMany({
    where: {
      customerId: { in: customerIds },
      status: "APPROVED",
      rating: { not: null },
    },
    orderBy: { createdAt: "desc" },
  });

  const allRatings = visits.filter((v) => v.rating !== null);
  const generalAvg =
    allRatings.length > 0
      ? allRatings.reduce((sum, v) => sum + (v.rating ?? 0), 0) / allRatings.length
      : 0;
  const generalCount = allRatings.length;

  const generalDistribution = [0, 0, 0, 0, 0];
  allRatings.forEach((v) => {
    if (v.rating && v.rating >= 1 && v.rating <= 5) {
      generalDistribution[v.rating - 1]++;
    }
  });

  const staffStats = staff.map((member) => {
    const staffVisits = visits.filter((v) => v.staffId === member.id && v.rating !== null);
    const avg =
      staffVisits.length > 0
        ? staffVisits.reduce((sum, v) => sum + (v.rating ?? 0), 0) / staffVisits.length
        : 0;

    const distribution = [0, 0, 0, 0, 0];
    staffVisits.forEach((v) => {
      if (v.rating && v.rating >= 1 && v.rating <= 5) {
        distribution[v.rating - 1]++;
      }
    });

    const reviews = staffVisits.map((v) => {
      const cust = v.customerId ? customerMap.get(v.customerId) : undefined;
      return {
        id: v.id,
        rating: v.rating!,
        comment: v.comment || null,
        createdAt: v.createdAt.toISOString(),
        customerName: cust?.name || "Cliente Registrado",
        customerWhatsapp: cust?.whatsapp || "",
      };
    });

    return {
      id: member.id,
      name: member.name,
      role: member.role,
      photoUrl: member.photoUrl || null,
      avgRating: avg,
      totalRatings: staffVisits.length,
      distribution,
      reviews,
    };
  });

  const unassignedVisits = visits.filter((v) => !v.staffId && v.rating !== null);
  const unassignedCount = unassignedVisits.length;

  const isGabinete = (barbershop?.vertical || "").toUpperCase() === "GABINETE" || (barbershop?.vertical || "").toUpperCase() === "SALON" || (barbershop?.vertical || "").toUpperCase() === "ESTILISTA";
  const accentOv = isGabinete || terms.hasCustomAccent ? terms.accentColor : undefined;

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-32">
      {/* HERO */}
      <PanelHero
        imageUrl={terms.heroImage}
        imagePosition="center 30%"
        eyebrow="Rendimiento por Persona"
        badge={
          <span className="bg-[#e8a33d]/15 text-[#e8a33d] border border-[#e8a33d]/30 px-2 py-0.5 text-[9px] font-mono rounded-full uppercase tracking-[0.2em]">
            ★ {generalAvg.toFixed(1)} Promedio
          </span>
        }
        title={terms.staffTitle}
        subtitle={`Calificaciones y desempeño de tu equipo en tiempo real.`}
        minHeight={260}
      />

      {/* MÉTRICAS RÁPIDAS */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <MetricTile
          label="Calificación General"
          value={generalAvg > 0 ? generalAvg.toFixed(1) : "—"}
          caption="Promedio de todas las reseñas"
          icon="★"
          accent="amber"
          accentOverride={accentOv}
        />
        <MetricTile
          label="Total Reseñas"
          value={generalCount}
          caption="Votos acumulados"
          icon="✎"
          accent="orange"
          accentOverride={accentOv}
        />
        <MetricTile
          label="Profesionales"
          value={staffStats.length}
          caption={unassignedCount > 0 ? `+${unassignedCount} sin asignar` : "Activos"}
          icon="✦"
          accent="green"
        />
      </div>

      <BarberosView
        barbershopId={barbershop?.id || barbershopId}
        checkinBaseUrl={checkinBaseUrl}
        generalAvg={generalAvg}
        generalCount={generalCount}
        generalDistribution={generalDistribution}
        staffStats={staffStats}
        unassignedCount={unassignedCount}
        currentBoxCode={barbershop?.currentBoxCode || ""}
        vertical={barbershop?.vertical}
        customTerms={barbershop?.customTerms}
      />
    </div>
  );
}