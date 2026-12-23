/**
 * Backfill idempotente para el sistema de múltiples servicios.
 *
 * Uso (después de aplicar el esquema con `prisma db push` o migraciones):
 *   npx tsx scripts/backfill-services.ts
 *
 * Qué hace:
 * 1. Crea 1 servicio por defecto para cada negocio que todavía no tenga servicios.
 * 2. Asigna ese servicio por defecto a las visitas históricas sin serviceId.
 * 3. Copia el contador actual de cada perfil al progreso de ese servicio por defecto.
 */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL is not set");
}

const adapter = new PrismaMariaDb(connectionString);
const prisma = new PrismaClient({ adapter });

function defaultServiceName(vertical?: string | null) {
  return (vertical || "").toUpperCase() === "BARBERIA"
    ? "Corte de cabello"
    : "Servicio general";
}

async function main() {
  console.log("🔧 Backfill de servicios...");

  const barbershops = await prisma.barbershop.findMany({
    select: {
      id: true,
      name: true,
      vertical: true,
      requiredCuts: true,
      loyaltyMode: true,
    },
  });

  let servicesCreated = 0;
  let visitsUpdated = 0;
  let progressCreated = 0;

  for (const shop of barbershops) {
    let services = await prisma.barberService.findMany({
      where: { barbershopId: shop.id },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    });

    if (services.length === 0) {
      const created = await prisma.barberService.create({
        data: {
          barbershopId: shop.id,
          name: defaultServiceName(shop.vertical),
          requiredCuts: shop.requiredCuts || 5,
          isActive: true,
          sortOrder: 0,
        },
      });
      services = [created];
      servicesCreated++;
      console.log(`  + Servicio por defecto para "${shop.name}": ${created.name}`);
    }

    const defaultService = services[0];

    // Visitas históricas sin servicio -> servicio por defecto
    const visitsResult = await prisma.barberVisit.updateMany({
      where: { barbershopId: shop.id, serviceId: null },
      data: { serviceId: defaultService.id },
    });
    visitsUpdated += visitsResult.count;

    // Progreso por perfil para el servicio por defecto
    const profiles = await prisma.customerProfile.findMany({
      where: { barbershopId: shop.id },
      select: {
        id: true,
        customerId: true,
        cutsCount: true,
        customer: {
          select: { cutsCount: true, lastVisitAt: true },
        },
      },
    });

    for (const profile of profiles) {
      const existing = await prisma.customerServiceProgress.findUnique({
        where: {
          profileId_serviceId: {
            profileId: profile.id,
            serviceId: defaultService.id,
          },
        },
      });
      if (existing) continue;

      const initialCuts =
        shop.loyaltyMode === "BY_ACCOUNT"
          ? profile.customer.cutsCount
          : profile.cutsCount;

      await prisma.customerServiceProgress.create({
        data: {
          barbershopId: shop.id,
          customerId: profile.customerId,
          profileId: profile.id,
          serviceId: defaultService.id,
          cutsCount: initialCuts,
          lastVisitAt: profile.customer.lastVisitAt,
        },
      });
      progressCreated++;
    }
  }

  console.log("✅ Backfill completado:");
  console.log(`   Servicios creados: ${servicesCreated}`);
  console.log(`   Visitas actualizadas: ${visitsUpdated}`);
  console.log(`   Progresos creados: ${progressCreated}`);
}

main()
  .catch((e) => {
    console.error("❌ Error en backfill:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
