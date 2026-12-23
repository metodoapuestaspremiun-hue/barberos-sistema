import { prisma } from "@/lib/prisma";
import { buildApprovalMessage, type ApprovalServiceInfo } from "@/lib/visit-messages";
import {
  getFinalThreshold,
  parseLoyaltyTiers,
  resolveLoyaltyTiers,
} from "@/lib/loyalty";

export interface WebChatStaff {
  id: string;
  name: string;
  role: string;
  photoUrl: string | null;
}

export interface WebChatProgress {
  serviceName: string | null;
  current: number;
  target: number;
  remaining: number;
  completed: boolean;
  total: number;
  isMultiService: boolean;
}

export type WebChatStep =
  | "NONE"
  | "PENDING"
  | "REJECTED"
  | "STAFF"
  | "RATING"
  | "FEEDBACK"
  | "REVIEW"
  | "DONE";

export interface WebChatState {
  hasVisit: boolean;
  visitId: string | null;
  status: string | null;
  sessionState: string;
  step: WebChatStep;
  message: string | null;
  progress: WebChatProgress | null;
  assignedStaff: WebChatStaff | null;
  staffOptions: WebChatStaff[];
  rating: number | null;
  comment: string | null;
  reviewUrl: string | null;
  serviceName: string | null;
  customer: {
    name: string;
    whatsapp: string;
  };
}

function toStaff(
  member: {
    id: string;
    name: string;
    role: string;
    photoUrl: string | null;
  },
  barbershopId: string
): WebChatStaff {
  return {
    id: member.id,
    name: member.name,
    role: member.role || "BARBER",
    // La foto se sirve por endpoint propio (binario) en vez de incrustar
    // base64 de varios MB dentro del JSON de estado.
    photoUrl: member.photoUrl
      ? `/api/webchat/${barbershopId}/staff-photo/${member.id}`
      : null,
  };
}

/**
 * Construye el estado completo que consume el chat web: paso actual, progreso
 * visual, técnico asignado/opciones y URL de reseña de Google.
 */
export async function getWebChatState(
  barbershopId: string,
  customerId: string
): Promise<WebChatState | null> {
  // Todas las lecturas son independientes: se lanzan en paralelo para minimizar
  // la latencia contra la base de datos remota (1 sola ronda de red).
  const [
    customer,
    visit,
    barbershop,
    staffMembers,
    activeServices,
    allProgress,
  ] = await Promise.all([
    prisma.barberCustomer.findFirst({
      where: { id: customerId, barbershopId },
      include: { profiles: true },
    }),
    prisma.barberVisit.findFirst({
      where: { customerId, barbershopId },
      orderBy: { createdAt: "desc" },
    }),
    prisma.barbershop.findUnique({ where: { id: barbershopId } }),
    prisma.barberStaff.findMany({
      where: { barbershopId },
      orderBy: { name: "asc" },
      select: { id: true, name: true, role: true, photoUrl: true },
    }),
    prisma.barberService.findMany({
      where: { barbershopId, isActive: true },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      select: { id: true, name: true, requiredCuts: true },
    }),
    prisma.customerServiceProgress.findMany({
      where: { barbershopId, customerId },
      select: { profileId: true, serviceId: true, cutsCount: true },
    }),
  ]);

  if (!customer || !barbershop) return null;

  const customerInfo = {
    name: customer.name || customer.profiles[0]?.name || "",
    whatsapp: customer.whatsapp,
  };

  if (!visit) {
    return {
      hasVisit: false,
      visitId: null,
      status: null,
      sessionState: customer.sessionState,
      step: "NONE",
      message: null,
      progress: null,
      assignedStaff: null,
      staffOptions: [],
      rating: null,
      comment: null,
      reviewUrl: null,
      serviceName: null,
      customer: customerInfo,
    };
  }

  const reviewUrl =
    barbershop.googleMapsUrl ||
    `${process.env.NEXT_PUBLIC_BASE_URL || "http://www.barberosplus.com"}/r/${barbershop.id}`;

  const base = {
    hasVisit: true,
    visitId: visit.id,
    status: visit.status,
    sessionState: customer.sessionState,
    rating: visit.rating,
    comment: visit.comment,
    reviewUrl,
    customer: customerInfo,
  };

  if (visit.status === "PENDING") {
    return {
      ...base,
      step: "PENDING",
      message: null,
      progress: null,
      assignedStaff: null,
      staffOptions: [],
      serviceName: null,
    };
  }

  if (visit.status === "REJECTED") {
    return {
      ...base,
      step: "REJECTED",
      message: "No pudimos validar tu check-in. Por favor, acércate a la caja. ✂️",
      progress: null,
      assignedStaff: null,
      staffOptions: [],
      serviceName: null,
    };
  }

  // APPROVED
  const isMultiService = activeServices.length > 1;
  const selectedService =
    (visit.serviceId
      ? activeServices.find((s) => s.id === visit.serviceId)
      : null) ||
    (activeServices.length === 1 ? activeServices[0] : null);

  const profile = visit.profileId
    ? customer.profiles.find((p) => p.id === visit.profileId) || null
    : null;

  const serviceProgress =
    isMultiService && selectedService && visit.profileId
      ? allProgress.find(
          (p) =>
            p.profileId === visit.profileId &&
            p.serviceId === selectedService.id
        ) || null
      : null;

  let total: number;
  let target: number;
  if (isMultiService && selectedService) {
    total = serviceProgress?.cutsCount ?? 0;
    target = Math.max(1, selectedService.requiredCuts);
  } else {
    total =
      barbershop.loyaltyMode === "BY_ACCOUNT"
        ? customer.cutsCount
        : (profile?.cutsCount ?? customer.cutsCount);
    const hasCustomTiers =
      parseLoyaltyTiers(barbershop.loyaltyTiers) !== null ||
      Boolean(barbershop.customTerms);
    target = hasCustomTiers
      ? Math.max(1, getFinalThreshold(resolveLoyaltyTiers(barbershop)))
      : Math.max(1, barbershop.requiredCuts);
  }

  const current =
    total > 0 && total % target === 0 ? target : total % target;
  const progress: WebChatProgress = {
    serviceName: isMultiService && selectedService ? selectedService.name : null,
    current,
    target,
    remaining: Math.max(0, target - current),
    completed: current >= target,
    total,
    isMultiService,
  };

  let step: WebChatStep = "RATING";
  if (customer.sessionState === "AWAITING_STAFF") {
    // Si no hay técnicos, se salta la selección y se califica directo
    step = staffMembers.length > 0 ? "STAFF" : "RATING";
  } else if (customer.sessionState === "AWAITING_RATING") step = "RATING";
  else if (customer.sessionState === "AWAITING_FEEDBACK") step = "FEEDBACK";
  else if (customer.sessionState === "IDLE") {
    if (visit.rating === 5) step = "REVIEW";
    else if (visit.rating !== null) step = "DONE";
    else step = "RATING";
  }

  const assignedStaff = visit.staffId
    ? staffMembers.find((s) => s.id === visit.staffId) || null
    : null;

  const serviceInfo: ApprovalServiceInfo | null =
    isMultiService && selectedService
      ? {
          id: selectedService.id,
          name: selectedService.name,
          requiredCuts: selectedService.requiredCuts,
          cutsCount: total,
          isMultiService: true,
        }
      : null;

  const message = buildApprovalMessage({
    barbershop,
    customer,
    profile,
    staffMembers,
    staffId: visit.staffId,
    service: serviceInfo,
  });

  return {
    ...base,
    step,
    message,
    progress,
    assignedStaff: assignedStaff ? toStaff(assignedStaff, barbershopId) : null,
    staffOptions: staffMembers.map((m) => toStaff(m, barbershopId)),
    serviceName:
      isMultiService && selectedService ? selectedService.name : null,
  };
}
