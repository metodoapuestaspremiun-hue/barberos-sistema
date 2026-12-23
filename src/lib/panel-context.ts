import "server-only";
import { cache } from "react";
import { verifySession } from "@/lib/dal";
import { prisma } from "@/lib/prisma";
import { getTenantTerms } from "@/lib/tenant-dictionary";

/**
 * Contexto compartido del panel para una misma petición/render.
 * Evita que layout y página consulten por separado el negocio y el plan.
 */
export const getPanelContext = cache(async () => {
  const session = await verifySession();

  const barbershop = await prisma.barbershop.findUnique({
    where: { id: session.barbershopId },
    select: {
      id: true,
      name: true,
      vertical: true,
      customTerms: true,
      loyaltyTiers: true,
      requiredCuts: true,
      loyaltyMode: true,
      allowTransfers: true,
      businessInfo: true,
      visitDurationMin: true,
      riskThresholdNormal: true,
      riskThresholdAt: true,
      planType: true,
      planStatus: true,
      whatsappNumber: true,
      whatsappConnected: true,
      evolutionInstance: true,
      currentBoxCode: true,
      services: {
        where: { isActive: true },
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
        select: {
          id: true,
          name: true,
          requiredCuts: true,
          sortOrder: true,
        },
      },
    },
  });

  const isPremium =
    barbershop?.planType === "PREMIUM" &&
    ["ACTIVE", "TRIAL"].includes(barbershop?.planStatus || "");

  const terms = getTenantTerms(barbershop?.vertical, barbershop?.customTerms);

  return {
    session,
    barbershop,
    isPremium,
    terms,
  };
});
