import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { verifyWebChatToken } from "@/lib/webchat-token";
import { buildApprovalMessage } from "@/lib/visit-messages";
import { getApprovalServiceInfo } from "@/lib/services";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: barbershopId } = await params;
    const token = request.nextUrl.searchParams.get("token");
    const payload = await verifyWebChatToken(token);
    if (!payload || payload.barbershopId !== barbershopId) {
      return NextResponse.json({ error: "Sesión inválida" }, { status: 401 });
    }

    const customer = await prisma.barberCustomer.findFirst({
      where: { id: payload.customerId, barbershopId },
      include: { profiles: true },
    });
    if (!customer) {
      return NextResponse.json({ error: "Sesión inválida" }, { status: 404 });
    }

    const visit = await prisma.barberVisit.findFirst({
      where: { customerId: customer.id, barbershopId },
      orderBy: { createdAt: "desc" },
    });

    if (!visit) {
      return NextResponse.json({
        hasVisit: false,
        sessionState: customer.sessionState,
      });
    }

    if (visit.status === "PENDING") {
      return NextResponse.json({
        hasVisit: true,
        visitId: visit.id,
        status: "PENDING",
        sessionState: customer.sessionState,
      });
    }

    if (visit.status === "REJECTED") {
      return NextResponse.json({
        hasVisit: true,
        visitId: visit.id,
        status: "REJECTED",
        sessionState: customer.sessionState,
        message:
          "No pudimos validar tu check-in. Por favor, acércate a la caja. ✂️",
      });
    }

    // APPROVED: reconstruir el mismo mensaje que enviaría el panel por WhatsApp
    const [barbershop, staffMembers] = await Promise.all([
      prisma.barbershop.findUnique({ where: { id: barbershopId } }),
      prisma.barberStaff.findMany({
        where: { barbershopId },
        orderBy: { name: "asc" },
      }),
    ]);
    if (!barbershop) {
      return NextResponse.json({ error: "Negocio no encontrado" }, { status: 404 });
    }

    const profile = visit.profileId
      ? customer.profiles.find((p) => p.id === visit.profileId) || null
      : null;

    const serviceInfo = await getApprovalServiceInfo({
      barbershopId,
      serviceId: visit.serviceId,
      profileId: visit.profileId,
    });

    const message = buildApprovalMessage({
      barbershop,
      customer,
      profile,
      staffMembers,
      staffId: visit.staffId,
      service: serviceInfo,
    });

    return NextResponse.json({
      hasVisit: true,
      visitId: visit.id,
      status: "APPROVED",
      sessionState: customer.sessionState,
      message,
    });
  } catch (error) {
    console.error("[GET /api/webchat/:id/status] Error:", error);
    return NextResponse.json(
      { error: "Error interno del servidor" },
      { status: 500 }
    );
  }
}
