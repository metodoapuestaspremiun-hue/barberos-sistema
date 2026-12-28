import { NextRequest, NextResponse, after } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { sendBarbershopWhatsAppMessage } from "@/lib/whatsapp-sender";
import { getProgressBar } from "@/lib/progress";
import { getEcuadorHour } from "@/lib/time-ec";
import { getTenantTerms } from "@/lib/tenant-dictionary";
import {
  buildCustomLoyaltyVisitMessage,
  parseLoyaltyTiers,
  resolveLoyaltyTiers,
} from "@/lib/loyalty";
import {
  ensureDefaultService,
  getActiveServices,
  incrementServiceProgress,
} from "@/lib/services";

const VisitSchema = z.object({
  barbershopId: z.string().min(1, "barbershopId es requerido"),
  customerWhatsapp: z.string().optional(), // Opcional para visitas anónimas (CF)
  customerName: z.string().optional(),
  staffId: z.string().optional(),
  serviceId: z.string().optional(),
  // Motor: método de check-in
  checkinMethod: z.enum(["SELF", "BARBER_ASSISTED_KNOWN", "BARBER_ASSISTED_ANONYMOUS"]).optional(),
  // Motor: servicios prestados (lista de etiquetas, sin precio)
  services: z.array(z.string()).optional(),
});

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const parsed = VisitSchema.safeParse(body);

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

    const { barbershopId, customerWhatsapp, customerName, staffId, serviceId, checkinMethod, services } = parsed.data;
    const isAnonymous = checkinMethod === "BARBER_ASSISTED_ANONYMOUS" || !customerWhatsapp;
    const whatsapp = customerWhatsapp ? customerWhatsapp.replace(/\D/g, "") : null;

    // Si es anónima y falta el número, es válido — se registra como CF
    if (!isAnonymous && !whatsapp) {
      return NextResponse.json(
        { success: false, error: "customerWhatsapp es requerido para visitas identificadas" },
        { status: 400 }
      );
    }

    // Buscar barbería
    const barbershop = await prisma.barbershop.findUnique({
      where: { id: barbershopId },
      select: {
        requiredCuts: true,
        evolutionInstance: true,
        evolutionApiKey: true,
        whatsappProvider: true,
        zernioAccountId: true,
        vertical: true,
        customTerms: true,
        loyaltyTiers: true,
        loyaltyMode: true,
      },
    });

    if (!barbershop) {
      return NextResponse.json(
        { success: false, error: "Barbería no encontrada" },
        { status: 404 }
      );
    }

    // Resolver servicio realizado (1 por defecto en negocios de un solo servicio)
    let activeServices = await getActiveServices(barbershopId);
    if (activeServices.length === 0) {
      await ensureDefaultService(barbershopId);
      activeServices = await getActiveServices(barbershopId);
    }
    if (serviceId && !activeServices.some((s) => s.id === serviceId)) {
      return NextResponse.json(
        { success: false, error: "Servicio no válido para este negocio" },
        { status: 400 }
      );
    }
    let selectedService = serviceId
      ? activeServices.find((s) => s.id === serviceId) || null
      : null;
    if (!selectedService && activeServices.length === 1) {
      selectedService = activeServices[0];
    }
    if (!selectedService) {
      return NextResponse.json(
        { success: false, error: "Selecciona el servicio realizado" },
        { status: 400 }
      );
    }
    const isMultiService = activeServices.length > 1;

    // ======================================================
    // FLUJO A: Visita anónima — Consumidor Final (CF)
    // El barbero registra una visita sin identificar al cliente
    // ======================================================
    if (isAnonymous) {
      await Promise.all([
        prisma.barberVisit.create({
          data: {
            customerId: null,            // CF: sin cliente identificado
            barbershopId,                // Siempre requerido para scoping
            serviceId: selectedService.id,
            staffId: staffId ?? null,
            rating: null,
            status: "APPROVED",
            checkinMethod: "BARBER_ASSISTED_ANONYMOUS",
            visitHour: getEcuadorHour(new Date()),
            services: services ? JSON.stringify(services) : null,
          },
        }),
        prisma.barbershop.update({
          where: { id: barbershopId },
          data: { anonymousVisitCounter: { increment: 1 } },
        }),
      ]);
      return NextResponse.json(
        { success: true, anonymous: true, serviceId: selectedService.id },
        { status: 201 }
      );
    }

    // ======================================================
    // FLUJO B: Visita identificada — el barbero conoce al cliente
    // ======================================================

    // Upsert cliente y obtener nuevo conteo
    const nameToUse = customerName && customerName.trim() ? customerName.trim() : undefined;
    const customer = await prisma.barberCustomer.upsert({
      where: {
        barbershopId_whatsapp: {
          barbershopId,
          whatsapp: whatsapp!,
        },
      },
      update: {
        cutsCount: { increment: 1 },
        lastVisitAt: new Date(),
        sessionState: "AWAITING_RATING",
        ...(nameToUse ? { name: nameToUse } : {}),
      },
      create: {
        barbershopId,
        whatsapp: whatsapp!,
        name: nameToUse || "Sin Nombre",
        cutsCount: 1,
        sessionState: "AWAITING_RATING",
        lastVisitAt: new Date(),
        profiles: {
          create: {
            barbershopId,
            name: nameToUse || "Sin Nombre",
            cutsCount: 0,
          }
        }
      },
      include: {
        profiles: true
      }
    });

    let profileIdToUse = customer.activeProfileId;
    if (!profileIdToUse && customer.profiles && customer.profiles.length > 0) {
      profileIdToUse = customer.profiles[0].id;
    }

    // Actualizar perfil, crear visita y reparar activeProfileId en paralelo
    const [updatedProfile, , updatedServiceProgress] = await Promise.all([
      profileIdToUse
        ? prisma.customerProfile.update({
            where: { id: profileIdToUse },
            data: { cutsCount: { increment: 1 } }
          })
        : Promise.resolve(null),
      prisma.barberVisit.create({
        data: {
          customerId: customer.id,
          barbershopId,                  // Siempre incluir para scoping multi-tenant
          profileId: profileIdToUse,     // <- INYECTADO AHORA
          serviceId: selectedService.id,
          staffId: staffId ?? null,
          rating: null,
          status: "APPROVED",
          checkinMethod: checkinMethod ?? "BARBER_ASSISTED_KNOWN",
          visitHour: getEcuadorHour(new Date()),
          services: services ? JSON.stringify(services) : null,
        },
      }),
      profileIdToUse
        ? incrementServiceProgress({
            barbershopId,
            customerId: customer.id,
            profileId: profileIdToUse,
            serviceId: selectedService.id,
          })
        : Promise.resolve(null),
      profileIdToUse && customer.activeProfileId !== profileIdToUse
        ? prisma.barberCustomer.update({
            where: { id: customer.id },
            data: { activeProfileId: profileIdToUse }
          })
        : Promise.resolve(null),
    ]);


    const { requiredCuts } = barbershop;
    const activeCutsCount =
      barbershop.loyaltyMode === "BY_ACCOUNT"
        ? customer.cutsCount
        : (updatedProfile?.cutsCount ?? customer.cutsCount);

    let message = "";
    if (isMultiService) {
      const terms = getTenantTerms(barbershop.vertical, barbershop.customTerms);
      const serviceGoal = Math.max(1, selectedService.requiredCuts);
      const serviceCuts = updatedServiceProgress?.cutsCount ?? 0;
      const cutsInCurrentCycle = serviceCuts % serviceGoal === 0 && serviceCuts > 0
        ? serviceGoal
        : serviceCuts % serviceGoal;
      const progressBar = getProgressBar(cutsInCurrentCycle, serviceGoal);
      const remaining = serviceGoal - cutsInCurrentCycle;

      if (cutsInCurrentCycle >= serviceGoal) {
        message = `✂️ ¡${selectedService.name} registrado!\n\n📋 Servicio: ${selectedService.name}\nTu progreso: ${progressBar}\n\n🎉 ¡FELICIDADES! Completaste tus ${terms.rewardUnitPlural} de ${selectedService.name} y ganaste tu premio. 🎁\n\n📌 *Reclama tu premio directamente en caja en tu próxima visita.*\n\nPor favor, responde del 1 al 5 para calificar el servicio de ${selectedService.name}.`;
      } else {
        message = `✂️ ¡${selectedService.name} registrado!\n\n📋 Servicio: ${selectedService.name}\nTu progreso: ${progressBar}\n\n¡Te faltan ${remaining} para tu premio de ${selectedService.name}!\n\nPor favor, responde del 1 al 5 para calificar el servicio de ${selectedService.name}.`;
      }
    } else if (parseLoyaltyTiers(barbershop.loyaltyTiers) || barbershop.customTerms) {
      const terms = getTenantTerms(barbershop.vertical, barbershop.customTerms);
      const tiers = resolveLoyaltyTiers(barbershop);
      message = `${buildCustomLoyaltyVisitMessage({
        terms,
        tiers,
        cutsCount: activeCutsCount,
      })}\n\nPor favor, responde del 1 al 5 para calificar la atención de hoy.`;
    } else {
      const cutsInCurrentCycle = customer.cutsCount % requiredCuts === 0 && customer.cutsCount > 0
        ? requiredCuts
        : customer.cutsCount % requiredCuts;

      const progressBar = getProgressBar(cutsInCurrentCycle, requiredCuts);
      const remaining = requiredCuts - cutsInCurrentCycle;

      if (cutsInCurrentCycle >= requiredCuts) {
        message = `✂️ ¡Corte registrado!\n\nTu progreso: ${progressBar}\n\n🎉 ¡FELICIDADES! Has completado tus cortes y ganado tu RECOMPENSA GRATUITA. 🎁\n\n📌 *Reclama tu premio directamente en caja en tu próxima visita.* ¡Comparte la experiencia con tus amigos y recomendados para que ellos también aprovechen sus recompensas!\n\nPor favor, responde del 1 al 5 para calificar la atención de hoy.`;
      } else {
        message = `✂️ ¡Corte registrado!\n\nTu progreso: ${progressBar}\n\n¡Te faltan ${remaining} cortes para tu premio!\n\nPor favor, responde del 1 al 5 me para calificar la atención de hoy.`;
      }
    }

    // Enviar el WhatsApp después de responder al panel; `after` mantiene viva la invocación
    after(async () => {
      try {
        await sendBarbershopWhatsAppMessage({
          barbershop,
          to: whatsapp!, // garantizado no-null en Flujo B (validado antes con isAnonymous check)
          message,
        });
      } catch (error) {
        console.error("[Visits API] Error enviando WhatsApp en segundo plano:", error);
      }
    });

    return NextResponse.json(
      {
        success: true,
        customer: {
          cutsCount: customer.cutsCount,
        },
        serviceId: selectedService.id,
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("[Visits API] Error:", error);

    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { success: false, error: "Datos inválidos" },
        { status: 400 }
      );
    }

    return NextResponse.json(
      { success: false, error: "Error interno del servidor" },
      { status: 500 }
    );
  }
}
