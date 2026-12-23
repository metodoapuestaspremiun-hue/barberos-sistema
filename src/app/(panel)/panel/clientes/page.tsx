// filepath: src/app/(panel)/panel/clientes/page.tsx
import { prisma } from "@/lib/prisma";
import { getPanelContext } from "@/lib/panel-context";
import PanelHero from "@/components/redesign/PanelHero";
import MetricTile from "@/components/redesign/MetricTile";
import ClientesTabs from "@/components/panel/ClientesTabs";
import ExportDataButton from "@/components/panel/ExportDataButton";
import CustomerRegistrationQRCard from "@/components/panel/CustomerRegistrationQRCard";
import { resolveLoyaltyTiers } from "@/lib/loyalty";
import { ensureDefaultService, getActiveServices } from "@/lib/services";

export default async function ClientesPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const { session, barbershop, isPremium, terms } = await getPanelContext();
  const barbershopId = session.barbershopId;
  const { tab } = await searchParams;

  // Cargar en paralelo todo lo necesario para la pantalla de clientes
  const [profiles, staffList, redemptions, transfers, allVisits, servicesRaw, serviceProgress] = await Promise.all([
    prisma.customerProfile.findMany({
      where: { barbershopId, isActive: true },
      select: {
        id: true,
        name: true,
        cutsCount: true,
        createdAt: true,
        customer: {
          select: {
            whatsapp: true,
            name: true,
            cutsCount: true,
            sessionState: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
    }),
    prisma.barberStaff.findMany({
      where: { barbershopId },
      select: { id: true, name: true },
    }),
    prisma.loyaltyRedemption.findMany({
      where: { barbershopId },
      select: {
        id: true,
        profileId: true,
        serviceId: true,
        cutsAtRedemption: true,
        rewardThreshold: true,
        rewardLabel: true,
        redeemedAt: true,
      },
      orderBy: { redeemedAt: "desc" },
    }),
    prisma.cutTransfer.findMany({
      where: { barbershopId },
      select: {
        id: true,
        fromProfileId: true,
        toProfileId: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
    }),
    prisma.barberVisit.findMany({
      where: { barbershopId },
      select: {
        id: true,
        customerId: true,
        profileId: true,
        serviceId: true,
        staffId: true,
        status: true,
        rating: true,
        comment: true,
        createdAt: true,
      },
      orderBy: { createdAt: "desc" },
    }),
    prisma.barberService.findMany({
      where: { barbershopId, isActive: true },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      select: { id: true, name: true, requiredCuts: true },
    }),
    prisma.customerServiceProgress.findMany({
      where: { barbershopId },
      select: { profileId: true, serviceId: true, cutsCount: true },
    }),
  ]);

  let services = servicesRaw;
  if (services.length === 0) {
    await ensureDefaultService(barbershopId);
    services = await getActiveServices(barbershopId);
  }

  const staffMap = new Map(staffList.map((s) => [s.id, s.name]));
  const serviceMap = new Map(services.map((s) => [s.id, s.name]));

  const now = new Date();
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

  // Enriquecer cada PERFIL con sus estadísticas e historial detallado de visitas
  const enrichedProfiles = profiles.map((profile) => {
    const visits = allVisits.filter((v) => v.profileId === profile.id);
    const approvedVisits = visits.filter((v) => v.status === "APPROVED");
    const ratedVisits = approvedVisits.filter((v) => v.rating !== null);
    const avgRating =
      ratedVisits.length > 0
        ? ratedVisits.reduce((acc, v) => acc + (v.rating ?? 0), 0) / ratedVisits.length
        : null;

    const lastVisit = approvedVisits[0] ?? null;
    const isNewThisMonth =
      lastVisit !== null && lastVisit.createdAt >= startOfMonth;

    // Loyalty logic
    const activeCutsCount =
      barbershop?.loyaltyMode === "BY_ACCOUNT"
        ? profile.customer.cutsCount
        : profile.cutsCount;
    const isRecurrent = activeCutsCount >= 2;

    const profileProgressMap = new Map(
      serviceProgress
        .filter((p) => p.profileId === profile.id)
        .map((p) => [p.serviceId, p.cutsCount])
    );
    const profileServiceProgress = services.map((svc) => ({
      serviceId: svc.id,
      serviceName: svc.name,
      requiredCuts: svc.requiredCuts,
      cutsCount: profileProgressMap.get(svc.id) ?? 0,
    }));

    const profileRedemptions = redemptions
      .filter((r) => r.profileId === profile.id)
      .map((r) => ({
        id: r.id,
        serviceId: r.serviceId,
        cutsAtRedemption: r.cutsAtRedemption,
        rewardThreshold: r.rewardThreshold,
        rewardLabel: r.rewardLabel,
        redeemedAt: r.redeemedAt.toISOString(),
      }));

    const profileTransfersGiven = transfers
      .filter((t) => t.fromProfileId === profile.id)
      .map((t) => ({
        id: t.id,
        toProfileId: t.toProfileId,
        createdAt: t.createdAt.toISOString(),
      }));

    const profileTransfersReceived = transfers
      .filter((t) => t.toProfileId === profile.id)
      .map((t) => ({
        id: t.id,
        fromProfileId: t.fromProfileId,
        createdAt: t.createdAt.toISOString(),
      }));

    const history = visits.map((v) => ({
      id: v.id,
      createdAt: v.createdAt.toISOString(),
      status: v.status,
      rating: v.rating,
      comment: v.comment,
      serviceName: v.serviceId ? serviceMap.get(v.serviceId) || null : null,
      staffName: v.staffId ? staffMap.get(v.staffId) || "Profesional no encontrado" : null,
    }));

    return {
      id: profile.id,
      whatsapp: profile.customer.whatsapp,
      name: profile.name,
      customerName: profile.customer.name,
      cutsCount: activeCutsCount,
      avgRating,
      sessionState: profile.customer.sessionState,
      lastVisitAt: lastVisit?.createdAt ?? null,
      isNewThisMonth,
      isRecurrent,
      totalVisits: approvedVisits.length,
      history,
      serviceProgress: profileServiceProgress,
      redemptions: profileRedemptions,
      transfersGiven: profileTransfersGiven,
      transfersReceived: profileTransfersReceived,
    };
  });

  // Agrupar todas las visitas de Consumidor Final (CF) en una única entrada consolidada
  const cfVisits = allVisits.filter((v) => !v.customerId || !v.profileId);
  if (cfVisits.length > 0) {
    const lastCfVisit = cfVisits[0];
    enrichedProfiles.unshift({
      id: "cf-profile-synthetic",
      whatsapp: "CF",
      name: "Consumidor Final (CF)",
      customerName: "Consumidor Final (CF)",
      cutsCount: cfVisits.length,
      avgRating: null,
      sessionState: "CF",
      lastVisitAt: lastCfVisit.createdAt,
      isNewThisMonth: false,
      isRecurrent: false,
      totalVisits: cfVisits.length,
      history: cfVisits.map((v) => ({
        id: v.id,
        createdAt: v.createdAt.toISOString(),
        status: v.status,
        rating: v.rating,
        comment: v.comment,
        serviceName: v.serviceId ? serviceMap.get(v.serviceId) || null : null,
        staffName: v.staffId ? staffMap.get(v.staffId) || "Sin asignar" : "Sin asignar",
      })),
      serviceProgress: [],
      redemptions: [],
      transfersGiven: [],
      transfersReceived: [],
    });
  }

  const requiredCuts = barbershop?.requiredCuts ?? 5;
  const loyaltyTiers = resolveLoyaltyTiers({
    requiredCuts,
    vertical: barbershop?.vertical,
    customTerms: barbershop?.customTerms,
    loyaltyTiers: barbershop?.loyaltyTiers,
  });
  const allowTransfers = barbershop?.allowTransfers ?? true;

  const totalProfiles = enrichedProfiles.length;
  const recurrentProfiles = enrichedProfiles.filter((p) => p.isRecurrent).length;
  const newThisMonth = enrichedProfiles.filter((p) => p.isNewThisMonth).length;

  const isGabinete = (barbershop?.vertical || "").toUpperCase() === "GABINETE" || (barbershop?.vertical || "").toUpperCase() === "SALON" || (barbershop?.vertical || "").toUpperCase() === "ESTILISTA";
  const accentOv = isGabinete || terms.hasCustomAccent ? terms.accentColor : undefined;

  const heroImage =
    terms.dashboardImageClientes ||
    (isGabinete
      ? "https://images.unsplash.com/photo-1522337360788-8b13dee7a37e?w=1600&q=80"
      : "https://images.unsplash.com/photo-1503951914875-452162b0f3f1?w=1600&q=80");

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-32">
      {/* HERO */}
      <PanelHero
        imageUrl={heroImage}
        imagePosition="center 35%"
        eyebrow="Tu Base Viva"
        badge={
          <span className="bg-[#f3ece1]/10 text-[#f3ece1] border border-[#f3ece1]/20 px-2 py-0.5 text-[9px] font-mono rounded-full uppercase tracking-[0.2em]">
            {totalProfiles} Perfiles
          </span>
        }
        title="Clientes"
        subtitle="Base de clientes, fidelización e historial de visitas."
        action={
          isPremium && <ExportDataButton variant="compact" />
        }
        minHeight={260}
      />

      {/* MÉTRICAS RÁPIDAS */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <MetricTile
          label="Total Perfiles"
          value={totalProfiles}
          caption="Clientes en tu base"
          icon="◐"
          accent="orange"
          accentOverride={accentOv}
        />
        <MetricTile
          label="Recurrentes"
          value={recurrentProfiles}
          caption={`2+ ${terms.rewardUnitPlural} realizados`}
          icon="↻"
          accent="amber"
          accentOverride={accentOv}
        />
        <MetricTile
          label="Nuevos del Mes"
          value={newThisMonth}
          caption={`Primer ${terms.rewardUnitSingular} este mes`}
          icon="✦"
          accent="green"
        />
      </div>

      {/* TARJETA QR DE REGISTRO DE CLIENTES */}
      <CustomerRegistrationQRCard
        barbershopId={barbershopId}
        barbershopName={barbershop?.name || "Tu Negocio"}
        vertical={barbershop?.vertical}
        customTerms={barbershop?.customTerms}
      />

      {/* TABS DE CLIENTES */}
      <ClientesTabs
        customers={enrichedProfiles}
        initialTab={tab ?? "todos"}
        requiredCuts={requiredCuts}
        loyaltyMode={barbershop?.loyaltyMode ?? "BY_PROFILE"}
        vertical={barbershop?.vertical}
        customTerms={barbershop?.customTerms}
        tiers={loyaltyTiers}
        allowTransfers={allowTransfers && services.length <= 1}
        services={services.map((s) => ({
          id: s.id,
          name: s.name,
          requiredCuts: s.requiredCuts,
        }))}
      />
    </div>
  );
}