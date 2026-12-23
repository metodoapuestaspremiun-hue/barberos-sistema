import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { normalizeWhatsapp } from "@/lib/phone";
import { checkDbRateLimit } from "@/lib/rate-limit";
import { signWebChatToken } from "@/lib/webchat-token";

function isValidPhone(digits: string) {
  return digits.length >= 8 && digits.length <= 15;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: barbershopId } = await params;
    if (!barbershopId) {
      return NextResponse.json({ error: "Negocio no encontrado" }, { status: 404 });
    }

    const ip = request.headers.get("x-forwarded-for") || "unknown";
    const rateLimit = await checkDbRateLimit({
      key: `webchat:identify:${ip}:${barbershopId}`,
      maxAttempts: 40,
      windowMs: 60 * 1000,
    });
    if (!rateLimit.success) {
      return NextResponse.json(
        { error: "Demasiados intentos. Espera un momento e intenta de nuevo." },
        { status: 429 }
      );
    }

    let body: { phone?: unknown; name?: unknown };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });
    }

    const phoneRaw = typeof body.phone === "string" ? body.phone : "";
    const whatsapp = normalizeWhatsapp(phoneRaw);
    if (!isValidPhone(whatsapp)) {
      return NextResponse.json(
        { error: "Ingresa un número de WhatsApp válido." },
        { status: 400 }
      );
    }

    const barbershop = await prisma.barbershop.findUnique({
      where: { id: barbershopId },
      select: {
        id: true,
        name: true,
        loyaltyMode: true,
        requiredCuts: true,
        vertical: true,
        customTerms: true,
      },
    });
    if (!barbershop) {
      return NextResponse.json({ error: "Negocio no encontrado" }, { status: 404 });
    }

    const nameRaw = typeof body.name === "string" ? body.name.trim() : "";

    let customer = await prisma.barberCustomer.findUnique({
      where: {
        barbershopId_whatsapp: {
          barbershopId,
          whatsapp,
        },
      },
      include: { profiles: true },
    });

    if (!customer) {
      if (!nameRaw) {
        return NextResponse.json({ found: false });
      }
      if (nameRaw.length < 2 || nameRaw.length > 50) {
        return NextResponse.json(
          { error: "El nombre debe tener entre 2 y 50 caracteres." },
          { status: 400 }
        );
      }

      customer = await prisma.$transaction(async (tx) => {
        const existing = await tx.barberCustomer.findUnique({
          where: {
            barbershopId_whatsapp: {
              barbershopId,
              whatsapp,
            },
          },
          include: { profiles: true },
        });
        if (existing) return existing;

        const created = await tx.barberCustomer.create({
          data: {
            barbershopId,
            whatsapp,
            name: nameRaw,
            cutsCount: 0,
            sessionState: "IDLE",
          },
          include: { profiles: true },
        });

        const profile = await tx.customerProfile.create({
          data: {
            customerId: created.id,
            barbershopId,
            name: nameRaw,
            cutsCount: 0,
            isActive: true,
          },
        });

        await tx.barberCustomer.update({
          where: { id: created.id },
          data: { activeProfileId: profile.id },
        });

        return {
          ...created,
          activeProfileId: profile.id,
          profiles: [profile],
        };
      });
    } else if (!customer.profiles || customer.profiles.length === 0) {
      // Cuenta legacy sin perfil: crear uno para poder asociar la visita
      const profile = await prisma.customerProfile.create({
        data: {
          customerId: customer.id,
          barbershopId,
          name: customer.name || nameRaw || "Sin Nombre",
          cutsCount: 0,
          isActive: true,
        },
      });
      await prisma.barberCustomer.update({
        where: { id: customer.id },
        data: { activeProfileId: customer.activeProfileId || profile.id },
      });
      customer = {
        ...customer,
        activeProfileId: customer.activeProfileId || profile.id,
        profiles: [profile],
      };
    }

    const activeProfile =
      customer.profiles.find((p) => p.id === customer.activeProfileId) ||
      customer.profiles[0] ||
      null;
    const cutsCount =
      barbershop.loyaltyMode === "BY_ACCOUNT"
        ? customer.cutsCount
        : (activeProfile?.cutsCount ?? customer.cutsCount);

    const token = await signWebChatToken({
      barbershopId,
      customerId: customer.id,
    });

    return NextResponse.json({
      found: true,
      token,
      name: customer.name || activeProfile?.name || "",
      whatsapp,
      cutsCount,
      requiredCuts: barbershop.requiredCuts,
    });
  } catch (error) {
    console.error("[POST /api/webchat/:id/identify] Error:", error);
    return NextResponse.json(
      { error: "Error interno del servidor" },
      { status: 500 }
    );
  }
}
