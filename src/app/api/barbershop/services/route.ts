import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { ensureDefaultService, getActiveServices } from "@/lib/services";

const ServicesPayloadSchema = z.object({
  services: z
    .array(
      z.object({
        id: z.string().optional(),
        name: z.string().trim().min(1, "Nombre requerido").max(60),
        requiredCuts: z.number().int().min(1).max(50),
      })
    )
    .min(1, "Debe haber al menos un servicio"),
});

export async function GET(request: NextRequest) {
  try {
    const barbershopId = request.headers.get("x-barbershop-id");
    if (!barbershopId) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }

    const barbershop = await prisma.barbershop.findUnique({
      where: { id: barbershopId },
      select: { id: true },
    });
    if (!barbershop) {
      return NextResponse.json({ error: "Negocio no encontrado" }, { status: 404 });
    }

    let services = await getActiveServices(barbershopId);
    if (services.length === 0) {
      await ensureDefaultService(barbershopId);
      services = await getActiveServices(barbershopId);
    }

    return NextResponse.json({ services });
  } catch (error) {
    console.error("[GET /api/barbershop/services] Error:", error);
    return NextResponse.json({ error: "Error interno del servidor" }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const barbershopId = request.headers.get("x-barbershop-id");
    if (!barbershopId) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });
    }

    const parsed = ServicesPayloadSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Datos inválidos", details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const normalized = parsed.data.services.map((svc) => ({
      ...(svc.id ? { id: svc.id } : {}),
      name: svc.name.trim(),
      requiredCuts: svc.requiredCuts,
    }));

    const seen = new Set<string>();
    for (const svc of normalized) {
      const key = svc.name.toLowerCase();
      if (seen.has(key)) {
        return NextResponse.json(
          { error: "No puede haber dos servicios con el mismo nombre." },
          { status: 400 }
        );
      }
      seen.add(key);
    }

    const barbershop = await prisma.barbershop.findUnique({
      where: { id: barbershopId },
      select: { id: true },
    });
    if (!barbershop) {
      return NextResponse.json({ error: "Negocio no encontrado" }, { status: 404 });
    }

    const updatedServices = await prisma.$transaction(async (tx) => {
      const existing = await tx.barberService.findMany({
        where: { barbershopId },
      });
      const existingIds = new Set(existing.map((s) => s.id));
      const keptIds: string[] = [];

      for (let index = 0; index < normalized.length; index++) {
        const svc = normalized[index];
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

      // Con 1 solo servicio activo, su meta es la meta global del negocio
      if (keptIds.length === 1) {
        await tx.barbershop.update({
          where: { id: barbershopId },
          data: { requiredCuts: normalized[0].requiredCuts },
        });
      }

      return tx.barberService.findMany({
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
    });

    return NextResponse.json({ success: true, services: updatedServices });
  } catch (error) {
    console.error("[PATCH /api/barbershop/services] Error:", error);
    return NextResponse.json(
      { error: "Error interno del servidor" },
      { status: 500 }
    );
  }
}
