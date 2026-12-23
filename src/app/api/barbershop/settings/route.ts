import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { z } from "zod";

const settingsSchema = z.object({
  riskThresholdNormal: z.number().min(0.1).max(5).optional(),
  riskThresholdAt: z.number().min(0.2).max(10).optional(),
  loyaltyMode: z.enum(["BY_PROFILE", "BY_ACCOUNT"]).optional(),
  visitDurationMin: z.number().min(5).max(480).nullable().optional(),
  businessInfo: z.string().max(2000).nullable().optional(),
  requiredCuts: z.number().min(2).max(50).optional(),
  vertical: z.enum(["BARBERIA", "GABINETE", "SALON", "NEGOCIO", "ESTILISTA"]).optional(),
  customTerms: z
    .object({
      rewardUnitSingular: z.string().min(1).max(40).optional(),
      rewardUnitPlural: z.string().min(1).max(40).optional(),
      actionButtonText: z.string().min(1).max(60).optional(),
      brandName: z.string().min(1).max(60).optional(),
      businessTypeName: z.string().min(1).max(60).optional(),
      businessTypePlural: z.string().min(1).max(60).optional(),
      staffTitle: z.string().min(1).max(60).optional(),
      staffSingular: z.string().min(1).max(60).optional(),
      accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Color inválido").optional(),
      heroImage: z.string().max(600).optional(),
      dashboardImageReputacion: z.string().max(600).optional(),
      dashboardImageClientes: z.string().max(600).optional(),
      dashboardImageRetencion: z.string().max(600).optional(),
      dashboardImageRecupera: z.string().max(600).optional(),
    })
    .nullable()
    .optional(),
  loyaltyTiers: z
    .array(
      z.object({
        threshold: z.number().int().min(1).max(50),
        label: z.string().min(1).max(80),
        shortLabel: z.string().max(60).nullable().optional(),
      })
    )
    .nullable()
    .optional(),
  allowTransfers: z.boolean().optional(),
  services: z
    .array(
      z.object({
        id: z.string().optional(),
        name: z.string().min(1, "El nombre del servicio es requerido").max(60),
        requiredCuts: z.number().int().min(1).max(50),
      })
    )
    .min(1, "Debe haber al menos un servicio")
    .optional(),
});

export async function PATCH(request: NextRequest) {
  try {
    const barbershopId = request.headers.get("x-barbershop-id");
    if (!barbershopId) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }

    const body = await request.json();
    const parsed = settingsSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Datos inválidos", details: parsed.error.format() },
        { status: 400 }
      );
    }

    const data = parsed.data;

    // Validar servicios enviados (nombres únicos)
    let normalizedServices:
      | { id?: string; name: string; requiredCuts: number }[]
      | undefined;
    if (data.services !== undefined) {
      normalizedServices = data.services.map((svc) => ({
        ...(svc.id ? { id: svc.id } : {}),
        name: svc.name.trim(),
        requiredCuts: svc.requiredCuts,
      }));
      const seen = new Set<string>();
      for (const svc of normalizedServices) {
        const key = svc.name.toLowerCase();
        if (!key) {
          return NextResponse.json(
            { error: "Cada servicio debe tener un nombre." },
            { status: 400 }
          );
        }
        if (seen.has(key)) {
          return NextResponse.json(
            { error: "No puede haber dos servicios con el mismo nombre." },
            { status: 400 }
          );
        }
        seen.add(key);
      }
    }

    // Solo actualizar los campos que se han enviado
    const updateData: Record<string, unknown> = {};
    if (data.riskThresholdNormal !== undefined) updateData.riskThresholdNormal = data.riskThresholdNormal;
    if (data.riskThresholdAt !== undefined) updateData.riskThresholdAt = data.riskThresholdAt;
    if (data.loyaltyMode !== undefined) updateData.loyaltyMode = data.loyaltyMode;
    if (data.visitDurationMin !== undefined) updateData.visitDurationMin = data.visitDurationMin;
    if (data.businessInfo !== undefined) updateData.businessInfo = data.businessInfo;
    if (data.requiredCuts !== undefined) updateData.requiredCuts = data.requiredCuts;
    if (data.vertical !== undefined) updateData.vertical = data.vertical;
    if (data.customTerms !== undefined) {
      updateData.customTerms = data.customTerms ? JSON.stringify(data.customTerms) : null;
    }
    if (data.loyaltyTiers !== undefined) {
      updateData.loyaltyTiers =
        data.loyaltyTiers && data.loyaltyTiers.length > 0
          ? JSON.stringify(
              [...data.loyaltyTiers]
                .map((tier) => ({
                  threshold: tier.threshold,
                  label: tier.label.trim(),
                  ...(tier.shortLabel && tier.shortLabel.trim()
                    ? { shortLabel: tier.shortLabel.trim() }
                    : {}),
                }))
                .sort((a, b) => a.threshold - b.threshold)
            )
          : null;
    }
    if (data.allowTransfers !== undefined) updateData.allowTransfers = data.allowTransfers;

    // Con 1 solo servicio, su meta es la meta global del negocio
    if (normalizedServices && normalizedServices.length === 1) {
      updateData.requiredCuts = normalizedServices[0].requiredCuts;
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (normalizedServices) {
        const existing = await tx.barberService.findMany({
          where: { barbershopId },
        });
        const existingIds = new Set(existing.map((s) => s.id));
        const keptIds: string[] = [];

        for (let index = 0; index < normalizedServices.length; index++) {
          const svc = normalizedServices[index];
          if (svc.id && existingIds.has(svc.id)) {
            await tx.barberService.update({
              where: { id: svc.id },
              data: {
                name: svc.name,
                requiredCuts: svc.requiredCuts,
                sortOrder: index,
                isActive: true,
              },
            });
            keptIds.push(svc.id);
          } else {
            const created = await tx.barberService.create({
              data: {
                barbershopId,
                name: svc.name,
                requiredCuts: svc.requiredCuts,
                sortOrder: index,
                isActive: true,
              },
            });
            keptIds.push(created.id);
          }
        }

        // Servicios quitados: se desactivan (no se borran para conservar historial)
        await tx.barberService.updateMany({
          where: {
            barbershopId,
            isActive: true,
            ...(keptIds.length > 0 ? { id: { notIn: keptIds } } : {}),
          },
          data: { isActive: false },
        });
      }

      return tx.barbershop.update({
        where: { id: barbershopId },
        data: updateData,
        include: {
          services: {
            where: { isActive: true },
            orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
            select: { id: true, name: true, requiredCuts: true, sortOrder: true },
          },
        },
      });
    });

    return NextResponse.json({
      success: true,
      settings: {
        riskThresholdNormal: updated.riskThresholdNormal,
        riskThresholdAt: updated.riskThresholdAt,
        loyaltyMode: updated.loyaltyMode,
        visitDurationMin: updated.visitDurationMin,
        businessInfo: updated.businessInfo,
        requiredCuts: updated.requiredCuts,
        vertical: updated.vertical,
        customTerms: updated.customTerms,
        loyaltyTiers: updated.loyaltyTiers,
        allowTransfers: updated.allowTransfers,
        services: updated.services,
      },
    });
  } catch (error) {
    console.error("[Barbershop Settings PATCH Error]", error);
    return NextResponse.json(
      { error: "Error interno del servidor" },
      { status: 500 }
    );
  }
}
