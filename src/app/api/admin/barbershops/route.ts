import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { normalizeWhatsapp } from "@/lib/phone";

const ADMIN_SECRET = process.env.ADMIN_SECRET || "SUPER_ADMIN_PASSWORD_LOCAL_TEST";

function validateAdmin(request: NextRequest) {
  const authHeader = request.headers.get("Authorization");
  if (!authHeader || authHeader !== `Bearer ${ADMIN_SECRET}`) {
    return false;
  }
  return true;
}

import { createEvolutionInstance, configureEvolutionWebhook, deleteEvolutionInstance } from "@/lib/evolution";
import { defaultServiceName } from "@/lib/services";

const ServiceInputSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1, "Nombre de servicio requerido").max(60),
  requiredCuts: z.number().int().min(1).max(50).optional(),
});

const CreateBarbershopSchema = z.object({
  name: z.string().min(1),
  whatsappNumber: z.string().min(1),
  logoUrl: z.string().max(6_000_000).nullable().optional(),
  requiredCuts: z.number().default(5),
  googleMapsUrl: z.string().optional(),
  salesAgent: z.string().optional(),
  ownerPhone: z.string().optional(),
  planType: z.enum(["PRO", "PREMIUM"]).default("PRO"),
  vertical: z.enum(["BARBERIA", "GABINETE", "SALON", "NEGOCIO", "ESTILISTA"]).default("BARBERIA"),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha de inicio inválida").optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha de vencimiento inválida").optional(),
  services: z.array(ServiceInputSchema).min(1).optional(),
});

// GET /api/admin/barbershops - Listar todas las barberías
export async function GET(request: NextRequest) {
  if (!validateAdmin(request)) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  try {
    const barbershops = await prisma.barbershop.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        services: {
          orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
          select: {
            id: true,
            name: true,
            requiredCuts: true,
            isActive: true,
            sortOrder: true,
          },
        },
      },
    });
    return NextResponse.json(barbershops);
  } catch (error) {
    console.error("[Admin GET API] Error:", error);
    return NextResponse.json({ error: "Error interno del servidor" }, { status: 500 });
  }
}

// POST /api/admin/barbershops - Crear negocio (1 mes por defecto) + Creación dinámica de WhatsApp
export async function POST(request: NextRequest) {
  if (!validateAdmin(request)) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  try {
    const body = await request.json();
    const parsed = CreateBarbershopSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Datos inválidos", details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const data = parsed.data;
    const whatsapp = normalizeWhatsapp(data.whatsappNumber);

    // Nombre dinámico de la instancia basada en el nombre de la barbería
    const evolutionInstanceName = `barber_${whatsapp}`;

    // Intentar crear la instancia en Evolution API
    const instanceCreated = await createEvolutionInstance(evolutionInstanceName);
    if (!instanceCreated) {
      return NextResponse.json(
        { error: "No se pudo inicializar la instancia de WhatsApp en el servidor. Revisa credenciales de Evolution API." },
        { status: 500 }
      );
    }

    // Configurar webhook automático apuntando a producción
    const host = request.headers.get("host") || "";
    const isLocal = host.includes("localhost") || host.includes("127.0.0.1");
    const webhookUrl = isLocal
      ? "https://www.barberosplus.com/api/webhook/whatsapp"
      : `https://${host}/api/webhook/whatsapp`;
    await configureEvolutionWebhook(evolutionInstanceName, webhookUrl);

    const startAt = data.startDate
      ? new Date(`${data.startDate}T05:00:00.000Z`)
      : new Date();
    const trialEndsAt = data.endDate
      ? new Date(`${data.endDate}T05:00:00.000Z`)
      : new Date(startAt);
    if (!data.endDate) {
      trialEndsAt.setMonth(trialEndsAt.getMonth() + 1);
    }

    if (Number.isNaN(startAt.getTime()) || Number.isNaN(trialEndsAt.getTime())) {
      return NextResponse.json(
        { error: "Las fechas de inicio o vencimiento no son válidas." },
        { status: 400 }
      );
    }

    // Generar un PIN aleatorio numérico único de 6 dígitos
    const loginPin = Math.floor(100000 + Math.random() * 900000).toString();

    const servicesInput =
      data.services && data.services.length > 0
        ? data.services.map((svc) => ({
            name: svc.name.trim(),
            requiredCuts: svc.requiredCuts ?? data.requiredCuts,
          }))
        : [
            {
              name: defaultServiceName(data.vertical),
              requiredCuts: data.requiredCuts,
            },
          ];

    const uniqueServiceNames = new Set(
      servicesInput.map((svc) => svc.name.toLowerCase())
    );
    if (uniqueServiceNames.size !== servicesInput.length) {
      return NextResponse.json(
        { error: "No puede haber dos servicios con el mismo nombre." },
        { status: 400 }
      );
    }

    const effectiveRequiredCuts =
      servicesInput.length === 1 ? servicesInput[0].requiredCuts : data.requiredCuts;

    const barbershop = await prisma.barbershop.create({
      data: {
        name: data.name,
        whatsappNumber: whatsapp,
        logoUrl: data.logoUrl || null,
        evolutionInstance: evolutionInstanceName,
        evolutionApiKey: "", // Se usará la global por defecto
        requiredCuts: effectiveRequiredCuts,
        googleMapsUrl: data.googleMapsUrl || null,
        ownerPhone: data.ownerPhone || null,
        salesAgent: data.salesAgent?.trim() || null,
        planStatus: "TRIAL",
        planType: data.planType || "PRO",
        vertical: data.vertical || "BARBERIA",
        createdAt: startAt,
        trialEndsAt,
        connectionStatus: "DISCONNECTED",
        loginPin,
        services: {
          create: servicesInput.map((svc, index) => ({
            name: svc.name,
            requiredCuts: svc.requiredCuts,
            sortOrder: index,
            isActive: true,
          })),
        },
      },
      include: {
        services: {
          orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
        },
      },
    });

    // Enviar webhook a barberosplus.com (SÍNCRONO - esperamos respuesta)
    let commissionData: {
      hasCommission: boolean;
      commissionStatus: string;
      referredByName: string | null;
      referredByCode: string | null;
    } = {
      hasCommission: false,
      commissionStatus: "PENDING",
      referredByName: null,
      referredByCode: null,
    };

    if (data.name && data.whatsappNumber) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000); // 5 segundos timeout

        const webhookResponse = await fetch(
          process.env.BARBEROSPLUS_WEBHOOK_URL || "https://barberosplus.com/api/webhook/new-barbershop",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-api-key": process.env.REFERRAL_WEBHOOK_KEY || "",
            },
            body: JSON.stringify({
              event: "barbershop_created",
              barbershop: {
                name: data.name,
                phoneBusiness: data.whatsappNumber,
                phonePersonal: data.ownerPhone || null,
                plan: data.planType || "PRO",
              },
              timestamp: new Date().toISOString(),
            }),
            signal: controller.signal,
          }
        );
        clearTimeout(timeout);

        if (webhookResponse.ok) {
          const result = await webhookResponse.json();
          commissionData = {
            hasCommission: result.hasCommission === true,
            commissionStatus: result.hasCommission ? "CONFIRMED" : "NO_COMMISSION",
            referredByName: result.referredBy?.name || null,
            referredByCode: result.referredBy?.code || null,
          };
        }
      } catch (error) {
        console.error("[Webhook barberosplus] Error o timeout:", error);
        // commissionData queda en PENDING
      }
    }

    // Actualizar barbería con datos de comisión
    const updatedBarbershop = await prisma.barbershop.update({
      where: { id: barbershop.id },
      data: {
        hasCommission: commissionData.hasCommission,
        commissionStatus: commissionData.commissionStatus,
        referredByName: commissionData.referredByName,
        referredByCode: commissionData.referredByCode,
      },
    });

    return NextResponse.json(updatedBarbershop, { status: 201 });
  } catch (error) {
    console.error("[Admin POST API] Error:", error);
    if (typeof error === "object" && error !== null && "code" in error && (error as { code: string }).code === "P2002") {
      return NextResponse.json({ error: "El número de WhatsApp ya está registrado." }, { status: 400 });
    }
    return NextResponse.json({ error: "Error interno del servidor" }, { status: 500 });
  }
}

const UpdateBarbershopSchema = z.object({
  barbershopId: z.string().min(1),
  planStatus: z.enum(["TRIAL", "ACTIVE", "SUSPENDED"]).optional(),
  planType: z.enum(["PRO", "PREMIUM"]).optional(),
  name: z.string().min(1).optional(),
  whatsappNumber: z.string().min(1).optional(),
  logoUrl: z.string().max(6_000_000).nullable().optional(),
  requiredCuts: z.number().optional(),
  googleMapsUrl: z.string().nullable().optional(),
  ownerPhone: z.string().nullable().optional(),
  salesAgent: z.string().nullable().optional(),
  vertical: z.enum(["BARBERIA", "GABINETE", "SALON", "NEGOCIO", "ESTILISTA"]).optional(),
  createdAt: z.string().nullable().optional(),
  trialEndsAt: z.string().nullable().optional(),
  services: z.array(ServiceInputSchema).min(1).optional(),
});

// PATCH /api/admin/barbershops - Cambiar planStatus/planType manualmente o editar datos de la barbería
export async function PATCH(request: NextRequest) {
  if (!validateAdmin(request)) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  try {
    const body = await request.json();
    const parsed = UpdateBarbershopSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json({ error: "Datos inválidos", details: parsed.error.flatten().fieldErrors }, { status: 400 });
    }

    const { barbershopId, planStatus, planType, name, whatsappNumber, logoUrl, requiredCuts, googleMapsUrl, salesAgent, vertical, createdAt, trialEndsAt, services } = parsed.data;

    let normalizedServices:
      | { id?: string; name: string; requiredCuts: number }[]
      | undefined;
    if (services !== undefined) {
      const existingShop = await prisma.barbershop.findUnique({
        where: { id: barbershopId },
        select: { requiredCuts: true },
      });
      const fallbackGoal = requiredCuts ?? existingShop?.requiredCuts ?? 5;
      normalizedServices = services.map((svc) => ({
        ...(svc.id ? { id: svc.id } : {}),
        name: svc.name.trim(),
        requiredCuts: svc.requiredCuts ?? fallbackGoal,
      }));
      const seen = new Set<string>();
      for (const svc of normalizedServices) {
        const key = svc.name.toLowerCase();
        if (!key) {
          return NextResponse.json({ error: "Cada servicio debe tener un nombre." }, { status: 400 });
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

    // Construir data de actualización de forma dinámica
    const updateData: Prisma.BarbershopUpdateInput = {};
    if (planStatus !== undefined) updateData.planStatus = planStatus;
    if (planType !== undefined) updateData.planType = planType;
    if (name !== undefined) updateData.name = name;
    if (logoUrl !== undefined) updateData.logoUrl = logoUrl;
    if (requiredCuts !== undefined) updateData.requiredCuts = requiredCuts;
    if (googleMapsUrl !== undefined) updateData.googleMapsUrl = googleMapsUrl;
    if (salesAgent !== undefined) updateData.salesAgent = salesAgent;
    if (vertical !== undefined) updateData.vertical = vertical;

    // Con 1 solo servicio, su meta es la meta global del negocio
    if (normalizedServices && normalizedServices.length === 1) {
      updateData.requiredCuts = normalizedServices[0].requiredCuts;
    }

    if (createdAt !== undefined) {
      if (createdAt === null) {
        return NextResponse.json({ error: "La fecha de inicio es requerida." }, { status: 400 });
      }
      const parsedStart = new Date(createdAt);
      if (Number.isNaN(parsedStart.getTime())) {
        return NextResponse.json({ error: "Fecha de inicio inválida." }, { status: 400 });
      }
      updateData.createdAt = parsedStart;
    }

    if (trialEndsAt !== undefined) {
      if (trialEndsAt === null) {
        updateData.trialEndsAt = null;
      } else {
        const parsedEnd = new Date(trialEndsAt);
        if (Number.isNaN(parsedEnd.getTime())) {
          return NextResponse.json({ error: "Fecha de vencimiento inválida." }, { status: 400 });
        }
        updateData.trialEndsAt = parsedEnd;
      }
    }
    
    if (whatsappNumber !== undefined) {
      const normalized = normalizeWhatsapp(whatsappNumber);
      updateData.whatsappNumber = normalized;
      const newInstanceName = `barber_${normalized}`;
      updateData.evolutionInstance = newInstanceName;

      // Crear instancia en Evolution y configurar su webhook de forma segura
      try {
        await createEvolutionInstance(newInstanceName);
        const protocol = request.headers.get("x-forwarded-proto") || "https";
        const host = request.headers.get("host") || "barberos-rho-henna.vercel.app";
        const webhookUrl = `${protocol}://${host}/api/webhook/whatsapp`;
        await configureEvolutionWebhook(newInstanceName, webhookUrl);
      } catch (e) {
        console.error("[Admin PATCH] Error creating/configuring evolution instance:", e);
      }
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
            orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
            select: {
              id: true,
              name: true,
              requiredCuts: true,
              isActive: true,
              sortOrder: true,
            },
          },
        },
      });
    });

    return NextResponse.json(updated);
  } catch (error) {
    console.error("[Admin PATCH API] Error:", error);
    return NextResponse.json({ error: "Error interno del servidor" }, { status: 500 });
  }
}

// DELETE /api/admin/barbershops - Eliminar barbería + instancia Evolution
export async function DELETE(request: NextRequest) {
  if (!validateAdmin(request)) {
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const barbershopId = searchParams.get("id");

    if (!barbershopId) {
      return NextResponse.json({ error: "Se requiere el ID de la barbería" }, { status: 400 });
    }

    // Buscar la barbería para obtener la instancia de Evolution
    const barbershop = await prisma.barbershop.findUnique({
      where: { id: barbershopId },
    });

    if (!barbershop) {
      return NextResponse.json({ error: "Barbería no encontrada" }, { status: 404 });
    }

    // Eliminar la instancia de Evolution API
    await deleteEvolutionInstance(barbershop.evolutionInstance);

    // Obtener los IDs de clientes asociados a la barbería para borrar sus visitas
    const customers = await prisma.barberCustomer.findMany({
      where: { barbershopId },
      select: { id: true },
    });
    const customerIds = customers.map((c) => c.id);

    // Eliminar datos relacionados en orden
    await prisma.barberVisit.deleteMany({
      where: {
        customerId: {
          in: customerIds,
        },
      },
    });
    await prisma.barberCustomer.deleteMany({ where: { barbershopId } });
    await prisma.barberService.deleteMany({ where: { barbershopId } });
    await prisma.barberStaff.deleteMany({ where: { barbershopId } });
    await prisma.magicToken.deleteMany({ where: { barbershopId } });

    // Eliminar la barbería
    await prisma.barbershop.delete({ where: { id: barbershopId } });

    return NextResponse.json({ success: true, message: `Barbería "${barbershop.name}" eliminada correctamente.` });
  } catch (error) {
    console.error("[Admin DELETE API] Error:", error);
    return NextResponse.json({ error: "Error interno del servidor" }, { status: 500 });
  }
}

