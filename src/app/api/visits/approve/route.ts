import { NextRequest, NextResponse, after } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { sendBarbershopWhatsAppReply } from "@/lib/whatsapp-sender";
import {
  buildApprovalMessage,
  buildCompactApprovalMessage,
} from "@/lib/visit-messages";
import {
  buildRatingListReply,
  buildStaffCarouselReply,
  buildStaffListReply,
  type WhatsAppReply,
} from "@/lib/whatsapp-reply";
import {
  ensureDefaultService,
  getActiveServices,
  incrementServiceProgress,
} from "@/lib/services";

const ApproveSchema = z.object({
  visitId: z.string().min(1, "visitId es requerido"),
  staffId: z.string().optional(),
  serviceId: z.string().optional(),
});

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const parsed = ApproveSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: "Datos inválidos",
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    const barbershopId = request.headers.get("x-barbershop-id");
    if (!barbershopId) {
      return NextResponse.json({ success: false, error: "No autorizado" }, { status: 401 });
    }

    const { visitId, staffId } = parsed.data;

    // Buscar visita
    const visit = await prisma.barberVisit.findUnique({
      where: { id: visitId },
    });

    if (!visit) {
      return NextResponse.json(
        { success: false, error: "Visita no encontrada" },
        { status: 404 }
      );
    }

    // Regla de Negocio 2: Debe estar en estado PENDING
    if (visit.status !== "PENDING") {
      return NextResponse.json(
        { success: false, error: `La visita ya está en estado ${visit.status}` },
        { status: 400 }
      );
    }

    // Las visitas anónimas (CF) no tienen customerId y no pasan por aprobación
    if (!visit.customerId) {
      return NextResponse.json(
        { success: false, error: "Las visitas anónimas se aprueban automáticamente" },
        { status: 400 }
      );
    }

    // Obtener cliente, barbería y equipo en paralelo (validando pertenencia a la barbería autenticada)
    const [customer, barbershop, staffMembers] = await Promise.all([
      prisma.barberCustomer.findFirst({
        where: {
          id: visit.customerId,
          barbershopId,
        },
      }),
      prisma.barbershop.findUnique({
        where: { id: barbershopId },
      }),
      prisma.barberStaff.findMany({
        where: { barbershopId },
        orderBy: { name: "asc" },
      }),
    ]);

    if (!customer) {
      return NextResponse.json(
        { success: false, error: "Cliente no encontrado o no pertenece a su barbería" },
        { status: 403 }
      );
    }

    if (!barbershop) {
      return NextResponse.json({ success: false, error: "Barbería no encontrada" }, { status: 404 });
    }

    // Servicios activos del negocio (garantiza 1 por defecto en negocios legacy)
    let services = await getActiveServices(barbershopId);
    if (services.length === 0) {
      await ensureDefaultService(barbershopId);
      services = await getActiveServices(barbershopId);
    }

    const requestedServiceId = parsed.data.serviceId || visit.serviceId || null;
    if (parsed.data.serviceId && !services.some((s) => s.id === parsed.data.serviceId)) {
      return NextResponse.json(
        { success: false, error: "Servicio no válido para este negocio" },
        { status: 400 }
      );
    }

    let selectedService = requestedServiceId
      ? services.find((s) => s.id === requestedServiceId) || null
      : null;
    if (!selectedService && services.length === 1) {
      selectedService = services[0];
    }
    if (!selectedService) {
      return NextResponse.json(
        { success: false, error: "Selecciona el servicio realizado" },
        { status: 400 }
      );
    }

    const isMultiService = services.length > 1;
    const profileIdForProgress = visit.profileId || customer.activeProfileId || null;
    const effectiveStaffId = staffId ?? visit.staffId ?? null;

    // Si la visita ya tiene staffId (del QR individual del barbero), saltar pregunta de selección
    const alreadyHasStaff = !!effectiveStaffId;
    const hasStaffOptions = staffMembers.length > 0 && !alreadyHasStaff;
    const nextState = hasStaffOptions ? "AWAITING_STAFF" : "AWAITING_RATING";

    // Actualizar visita, cliente, perfil y progreso por servicio en paralelo
    const [updatedCustomer, updatedProfile, , updatedServiceProgress] = await Promise.all([
      prisma.barberCustomer.update({
        where: { id: customer.id },
        data: {
          cutsCount: { increment: 1 },
          lastVisitAt: new Date(),
          sessionState: nextState,
        },
      }),
      profileIdForProgress
        ? prisma.customerProfile.update({
            where: { id: profileIdForProgress },
            data: { cutsCount: { increment: 1 } },
          })
        : Promise.resolve(null),
      prisma.barberVisit.update({
        where: { id: visitId },
        data: {
          status: "APPROVED",
          staffId: effectiveStaffId,
          serviceId: selectedService.id,
          ...(profileIdForProgress && !visit.profileId
            ? { profileId: profileIdForProgress }
            : {}),
        },
      }),
      profileIdForProgress
        ? incrementServiceProgress({
            barbershopId,
            customerId: customer.id,
            profileId: profileIdForProgress,
            serviceId: selectedService.id,
          })
        : Promise.resolve(null),
    ]);

    // Chechebarber (Zernio) usa botones/listas nativas de WhatsApp y una barra
    // de progreso más limpia. Los demás negocios mantienen el mensaje de siempre.
    const isZernio = barbershop.whatsappProvider === "ZERNIO";
    const canUseInteractiveStaffList =
      isZernio && hasStaffOptions && staffMembers.length <= 10;

    const approvalParams = {
      barbershop,
      customer: updatedCustomer,
      profile: updatedProfile,
      staffMembers,
      staffId: effectiveStaffId,
      service: isMultiService
        ? {
            id: selectedService.id,
            name: selectedService.name,
            requiredCuts: selectedService.requiredCuts,
            cutsCount: updatedServiceProgress?.cutsCount ?? 0,
            isMultiService: true,
          }
        : null,
    };

    const message = isZernio
      ? buildCompactApprovalMessage(approvalParams)
      : buildApprovalMessage(approvalParams);

    let reply: WhatsAppReply = { type: "text", text: message };
    if (isZernio) {
      if (canUseInteractiveStaffList) {
        const baseUrl = (
          process.env.NEXT_PUBLIC_BASE_URL || "https://www.barberosplus.com"
        )
          .replace(/\/$/, "")
          .replace(/^http:\/\//i, "https://");
        const hasCarouselCompatiblePhoto = (photoUrl: string | null) =>
          !!photoUrl &&
          (photoUrl.startsWith("https://") ||
            /^data:image\/(jpeg|jpg|png);base64,/i.test(photoUrl));
        const allStaffHavePhoto = staffMembers.every((staff) =>
          hasCarouselCompatiblePhoto(staff.photoUrl)
        );

        if (allStaffHavePhoto && staffMembers.length >= 2) {
          reply = buildStaffCarouselReply(
            message,
            staffMembers.map((staff) => ({
              id: staff.id,
              name: staff.name,
              imageUrl: `${baseUrl}/api/webchat/${barbershop.id}/staff-photo/${staff.id}`,
            }))
          );
        } else {
          reply = buildStaffListReply(message, staffMembers);
        }
      } else if (!hasStaffOptions) {
        reply = buildRatingListReply(message);
      }
    }

    // Enviar el WhatsApp después de responder al panel; `after` mantiene viva la invocación.
    // En check-ins WEB el mensaje se entrega por el polling del chat web, no por WhatsApp.
    if (visit.checkinMethod !== "WEB") {
      after(async () => {
        try {
          await sendBarbershopWhatsAppReply({
            barbershop,
            to: customer.whatsapp,
            reply,
          });
        } catch (error) {
          console.error("[Approve API] Error enviando WhatsApp en segundo plano:", error);
        }
      });
    }

    return NextResponse.json({
      success: true,
      cutsCount: updatedCustomer.cutsCount,
      serviceId: selectedService.id,
    });
  } catch (error) {
    console.error("[Approve API] Error:", error);
    return NextResponse.json(
      { success: false, error: "Error interno del servidor" },
      { status: 500 }
    );
  }
}
