import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";

export interface ServiceSummary {
  id: string;
  name: string;
  requiredCuts: number;
  isActive: boolean;
  sortOrder: number;
}

export function defaultServiceName(vertical?: string | null): string {
  const v = (vertical || "").toUpperCase();
  if (v === "BARBERIA") return "Corte de cabello";
  if (v === "GABINETE" || v === "SALON" || v === "ESTILISTA") return "Servicio de belleza";
  return "Servicio general";
}

export async function getActiveServices(barbershopId: string): Promise<ServiceSummary[]> {
  return prisma.barberService.findMany({
    where: { barbershopId, isActive: true },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      name: true,
      requiredCuts: true,
      isActive: true,
      sortOrder: true,
    },
  });
}

/**
 * Garantiza que el negocio tenga al menos un servicio activo.
 * Se usa para negocios creados antes de existir el catálogo de servicios.
 */
export async function ensureDefaultService(
  barbershopId: string,
  opts?: { name?: string | null; requiredCuts?: number | null }
) {
  const existing = await prisma.barberService.findFirst({
    where: { barbershopId },
    orderBy: [{ isActive: "desc" }, { sortOrder: "asc" }, { createdAt: "asc" }],
  });
  if (existing) return existing;

  const shop = await prisma.barbershop.findUnique({
    where: { id: barbershopId },
    select: { vertical: true, requiredCuts: true },
  });

  return prisma.barberService.create({
    data: {
      barbershopId,
      name: opts?.name?.trim() || defaultServiceName(shop?.vertical),
      requiredCuts: opts?.requiredCuts ?? shop?.requiredCuts ?? 5,
      isActive: true,
      sortOrder: 0,
    },
  });
}

/**
 * Incrementa en 1 el contador de un perfil para un servicio específico.
 * Devuelve la fila actualizada (cutsCount ya incrementado).
 */
export async function incrementServiceProgress(params: {
  barbershopId: string;
  customerId: string;
  profileId: string;
  serviceId: string;
}) {
  const { barbershopId, customerId, profileId, serviceId } = params;
  const now = new Date();
  return prisma.customerServiceProgress.upsert({
    where: {
      profileId_serviceId: {
        profileId,
        serviceId,
      },
    },
    update: {
      cutsCount: { increment: 1 },
      lastVisitAt: now,
    },
    create: {
      barbershopId,
      customerId,
      profileId,
      serviceId,
      cutsCount: 1,
      lastVisitAt: now,
    },
  });
}

export async function incrementServiceProgressTx(
  tx: Prisma.TransactionClient,
  params: {
    barbershopId: string;
    customerId: string;
    profileId: string;
    serviceId: string;
  }
) {
  const { barbershopId, customerId, profileId, serviceId } = params;
  const now = new Date();
  return tx.customerServiceProgress.upsert({
    where: {
      profileId_serviceId: {
        profileId,
        serviceId,
      },
    },
    update: {
      cutsCount: { increment: 1 },
      lastVisitAt: now,
    },
    create: {
      barbershopId,
      customerId,
      profileId,
      serviceId,
      cutsCount: 1,
      lastVisitAt: now,
    },
  });
}

/**
 * Devuelve la información de servicio que necesita el mensaje de aprobación
 * para un negocio multi-servicio. Si el negocio tiene 1 solo servicio devuelve
 * null para conservar el flujo/mensaje clásico.
 */
export async function getApprovalServiceInfo(params: {
  barbershopId: string;
  serviceId: string | null;
  profileId: string | null;
}) {
  const services = await getActiveServices(params.barbershopId);
  if (services.length <= 1) return null;

  const service = params.serviceId
    ? services.find((s) => s.id === params.serviceId)
    : null;
  if (!service) return null;

  const progress =
    params.profileId
      ? await prisma.customerServiceProgress.findUnique({
          where: {
            profileId_serviceId: {
              profileId: params.profileId,
              serviceId: service.id,
            },
          },
        })
      : null;

  return {
    id: service.id,
    name: service.name,
    requiredCuts: service.requiredCuts,
    cutsCount: progress?.cutsCount ?? 0,
    isMultiService: true,
  };
}
