import { NextRequest, NextResponse, after } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { sendWhatsAppMessage } from "@/lib/evolution";
import { getProgressBar } from "@/lib/progress";
import { getTenantTerms } from "@/lib/tenant-dictionary";
import {
  buildCustomLoyaltyVisitMessage,
  parseLoyaltyTiers,
  resolveLoyaltyTiers,
} from "@/lib/loyalty";

const ApproveSchema = z.object({
  visitId: z.string().min(1, "visitId es requerido"),
  staffId: z.string().optional(),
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

    // Si la visita ya tiene staffId (del QR individual del barbero), saltar pregunta de selección
    const alreadyHasStaff = !!(staffId || visit.staffId);
    const hasStaffOptions = staffMembers.length > 0 && !alreadyHasStaff;
    const nextState = hasStaffOptions ? "AWAITING_STAFF" : "AWAITING_RATING";

    // Actualizar visita, cliente y perfil en paralelo
    const [updatedCustomer, updatedProfile] = await Promise.all([
      prisma.barberCustomer.update({
        where: { id: customer.id },
        data: {
          cutsCount: { increment: 1 },
          lastVisitAt: new Date(),
          sessionState: nextState,
        },
      }),
      visit.profileId
        ? prisma.customerProfile.update({
            where: { id: visit.profileId },
            data: { cutsCount: { increment: 1 } },
          })
        : Promise.resolve(null),
      prisma.barberVisit.update({
        where: { id: visitId },
        data: {
          status: "APPROVED",
          staffId: staffId ?? visit.staffId ?? null,
        },
      }),
    ]);

    // Construir mensaje de WhatsApp
    const requiredCuts = barbershop.requiredCuts;
    const activeCutsCount =
      barbershop.loyaltyMode === "BY_ACCOUNT"
        ? updatedCustomer.cutsCount
        : (updatedProfile?.cutsCount ?? updatedCustomer.cutsCount);

    let message = "";
    if (parseLoyaltyTiers(barbershop.loyaltyTiers) || barbershop.customTerms) {
      const terms = getTenantTerms(barbershop.vertical, barbershop.customTerms);
      const tiers = resolveLoyaltyTiers(barbershop);
      message = `${buildCustomLoyaltyVisitMessage({
        terms,
        tiers,
        cutsCount: activeCutsCount,
        approved: true,
      })}\n\n📌 *Asegúrate de guardarnos en tus contactos para que tus ${terms.rewardUnitPlural} se registren correctamente.*`;
    } else {
      const cutsInCurrentCycle = updatedCustomer.cutsCount % requiredCuts === 0 && updatedCustomer.cutsCount > 0
        ? requiredCuts
        : updatedCustomer.cutsCount % requiredCuts;

      const progressBar = getProgressBar(cutsInCurrentCycle, requiredCuts);
      const remaining = requiredCuts - cutsInCurrentCycle;

      if (cutsInCurrentCycle >= requiredCuts) {
        message = `✂️ ¡Tu check-in ha sido aprobado!\n\nTu progreso: ${progressBar}\n\n🎉 ¡FELICIDADES! Has completado tus cortes y ganado tu RECOMPENSA GRATUITA. 🎁\n\n📌 *Reclama tu premio directamente en caja en tu próxima visita.* ¡Comparte la experiencia con tus amigos y recomendados para que ellos también aprovechen sus recompensas!\n\n📌 *Asegúrate de guardarnos en tus contactos para que tus cortes se registren correctamente.*`;
      } else {
        message = `✂️ ¡Tu check-in ha sido aprobado!\n\nTu progreso: ${progressBar}\n\n¡Te faltan ${remaining} cortes para tu premio!\n\n📌 *Asegúrate de guardarnos en tus contactos para que tus cortes se registren correctamente.*`;
      }
    }

    if (hasStaffOptions) {
      const optionsText = staffMembers
        .map((s, idx) => `${idx + 1}. ${s.name}`)
        .join("\n");
      message += `\n\nAntes de finalizar, ¿quién te atendió hoy?\n\n${optionsText}\n\nResponde con el nombre o número.`;
    } else {
      // Personalizar con el nombre del barbero si ya fue pre-asignado (QR individual)
      const effectiveStaffId = staffId || visit.staffId;
      const assignedStaff = effectiveStaffId
        ? staffMembers.find((s) => s.id === effectiveStaffId)
        : null;
      message += assignedStaff
        ? `\n\nPor último, del 1 al 5, ¿cómo calificas tu servicio con ${assignedStaff.name} hoy? ⭐`
        : `\n\nPor favor, responde del 1 al 5 para calificar la atención de hoy.`;
    }

    // Enviar el WhatsApp después de responder al panel; `after` mantiene viva la invocación
    after(async () => {
      try {
        await sendWhatsAppMessage({
          instance: barbershop.evolutionInstance,
          apiKey: barbershop.evolutionApiKey,
          to: customer.whatsapp,
          message,
        });
      } catch (error) {
        console.error("[Approve API] Error enviando WhatsApp en segundo plano:", error);
      }
    });

    return NextResponse.json({
      success: true,
      cutsCount: updatedCustomer.cutsCount,
    });
  } catch (error) {
    console.error("[Approve API] Error:", error);
    return NextResponse.json(
      { success: false, error: "Error interno del servidor" },
      { status: 500 }
    );
  }
}
