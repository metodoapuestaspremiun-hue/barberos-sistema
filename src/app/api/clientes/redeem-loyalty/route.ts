import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import {
  getAvailableTiers,
  getFinalThreshold,
  resolveLoyaltyTiers,
} from "@/lib/loyalty";
import { getTenantTerms } from "@/lib/tenant-dictionary";

const RedeemSchema = z.object({
  profileId: z.string().min(1, "profileId es requerido"),
  rewardThreshold: z.number().int().positive().optional(),
  serviceId: z.string().optional(),
});

/**
 * POST /api/clientes/redeem-loyalty
 * Marca que un cliente reclamó un beneficio de fidelidad.
 * - Valida que el perfil pertenezca a la barbería autenticada.
 * - Valida que el nivel esté disponible según el contador y el historial del ciclo.
 * - En niveles intermedios no reinicia el contador; en el nivel final sí.
 * - Guarda registro histórico de la redención con el nivel y nombre del beneficio.
 */
export async function POST(request: NextRequest) {
  try {
    const barbershopId = request.headers.get("x-barbershop-id");
    if (!barbershopId) {
      return NextResponse.json({ success: false, error: "No autorizado" }, { status: 401 });
    }

    const body = await request.json();
    const parsed = RedeemSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: "Datos inválidos", details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const { profileId, rewardThreshold, serviceId } = parsed.data;

    // Buscar perfil y barbería
    const profile = await prisma.customerProfile.findFirst({
      where: { id: profileId, barbershopId, isActive: true },
      include: { customer: true },
    });

    if (!profile) {
      return NextResponse.json(
        { success: false, error: "Perfil no encontrado o no pertenece a tu negocio" },
        { status: 404 }
      );
    }

    const barbershop = await prisma.barbershop.findUnique({
      where: { id: barbershopId },
      select: {
        requiredCuts: true,
        loyaltyMode: true,
        vertical: true,
        customTerms: true,
        loyaltyTiers: true,
      },
    });

    if (!barbershop) {
      return NextResponse.json(
        { success: false, error: "Negocio no encontrado" },
        { status: 404 }
      );
    }

    // Canje por servicio específico (negocios multi-servicio)
    if (serviceId) {
      const service = await prisma.barberService.findFirst({
        where: { id: serviceId, barbershopId, isActive: true },
      });
      if (!service) {
        return NextResponse.json(
          { success: false, error: "Servicio no encontrado o no pertenece a tu negocio" },
          { status: 404 }
        );
      }

      const progress = await prisma.customerServiceProgress.findUnique({
        where: {
          profileId_serviceId: {
            profileId,
            serviceId: service.id,
          },
        },
      });
      const currentServiceCuts = progress?.cutsCount ?? 0;
      const threshold = Math.max(1, service.requiredCuts);

      if (currentServiceCuts < threshold) {
        return NextResponse.json(
          {
            success: false,
            error: `El cliente tiene ${currentServiceCuts} y necesita ${threshold} para reclamar el premio de ${service.name}`,
          },
          { status: 400 }
        );
      }

      const newServiceCuts = currentServiceCuts - threshold;
      const terms = getTenantTerms(barbershop.vertical, barbershop.customTerms);

      await prisma.$transaction(async (tx) => {
        await tx.loyaltyRedemption.create({
          data: {
            barbershopId,
            profileId,
            customerId: profile.customerId,
            serviceId: service.id,
            cutsAtRedemption: currentServiceCuts,
            rewardThreshold: threshold,
            rewardLabel: `${service.name} gratis`,
          },
        });
        await tx.customerServiceProgress.update({
          where: {
            profileId_serviceId: {
              profileId,
              serviceId: service.id,
            },
          },
          data: { cutsCount: newServiceCuts },
        });
      });

      return NextResponse.json({
        success: true,
        message: `${service.name} reclamado. Contador reiniciado a ${newServiceCuts}.`,
        newCutsCount: newServiceCuts,
        rewardThreshold: threshold,
        rewardLabel: `${service.name} gratis`,
        serviceId: service.id,
        unitPlural: terms.rewardUnitPlural,
      });
    }

    const tiers = resolveLoyaltyTiers(barbershop);
    const finalThreshold = getFinalThreshold(tiers);
    const isByAccount = barbershop.loyaltyMode === "BY_ACCOUNT";
    const currentCuts = isByAccount ? profile.customer.cutsCount : profile.cutsCount;

    const redemptions = await prisma.loyaltyRedemption.findMany({
      where: { barbershopId, profileId },
      orderBy: { redeemedAt: "desc" },
    });

    const availableTiers = getAvailableTiers(currentCuts, redemptions, tiers);
    const targetTier = rewardThreshold
      ? tiers.find((tier) => tier.threshold === rewardThreshold)
      : [...availableTiers].sort((a, b) => b.threshold - a.threshold)[0];

    if (!targetTier) {
      return NextResponse.json(
        {
          success: false,
          error: rewardThreshold
            ? `El beneficio de ${rewardThreshold} no está configurado para este negocio`
            : `El cliente tiene ${currentCuts} pero aún no tiene un beneficio disponible`,
        },
        { status: 400 }
      );
    }

    if (currentCuts < targetTier.threshold) {
      return NextResponse.json(
        {
          success: false,
          error: `El cliente tiene ${currentCuts} y necesita ${targetTier.threshold} para reclamar "${targetTier.label}"`,
        },
        { status: 400 }
      );
    }

    if (!availableTiers.some((tier) => tier.threshold === targetTier.threshold)) {
      return NextResponse.json(
        {
          success: false,
          error: `El beneficio "${targetTier.label}" ya fue reclamado en este ciclo`,
        },
        { status: 400 }
      );
    }

    const isFinalTier = targetTier.threshold >= finalThreshold;
    const newCuts = isFinalTier
      ? Math.max(0, currentCuts - finalThreshold)
      : currentCuts;

    // Ejecutar redención en transacción
    await prisma.$transaction(async (tx) => {
      await tx.loyaltyRedemption.create({
        data: {
          barbershopId,
          profileId,
          customerId: profile.customerId,
          cutsAtRedemption: currentCuts,
          rewardThreshold: targetTier.threshold,
          rewardLabel: targetTier.label,
        },
      });

      if (isByAccount) {
        await tx.barberCustomer.update({
          where: { id: profile.customerId },
          data: { cutsCount: newCuts },
        });
      } else {
        await tx.customerProfile.update({
          where: { id: profileId },
          data: { cutsCount: newCuts },
        });
      }
    });

    const terms = getTenantTerms(barbershop.vertical, barbershop.customTerms);

    return NextResponse.json({
      success: true,
      message: isFinalTier
        ? `${targetTier.label} reclamado. Contador reiniciado a ${newCuts}.`
        : `${targetTier.label} reclamado. El cliente conserva sus ${newCuts} ${terms.rewardUnitPlural} para el siguiente beneficio.`,
      newCutsCount: newCuts,
      rewardThreshold: targetTier.threshold,
      rewardLabel: targetTier.label,
    });
  } catch (error) {
    console.error("[Redeem Loyalty API] Error:", error);
    return NextResponse.json(
      { success: false, error: "Error interno del servidor" },
      { status: 500 }
    );
  }
}
