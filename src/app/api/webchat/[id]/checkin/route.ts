import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { buildCheckInMessage, performCheckIn } from "@/lib/checkin-flow";
import { verifyWebChatToken } from "@/lib/webchat-token";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: barbershopId } = await params;

    let body: { token?: unknown; staffId?: unknown };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Datos inválidos" }, { status: 400 });
    }

    const token = typeof body.token === "string" ? body.token : null;
    const payload = await verifyWebChatToken(token);
    if (!payload || payload.barbershopId !== barbershopId) {
      return NextResponse.json({ error: "Sesión inválida" }, { status: 401 });
    }

    const [barbershop, customer] = await Promise.all([
      prisma.barbershop.findUnique({ where: { id: barbershopId } }),
      prisma.barberCustomer.findFirst({
        where: { id: payload.customerId, barbershopId },
        include: { profiles: true },
      }),
    ]);

    if (!barbershop || !customer) {
      return NextResponse.json({ error: "Sesión inválida" }, { status: 404 });
    }

    // Barbero pre-asignado si el QR escaneado era el individual (?staff=)
    const requestedStaffId =
      typeof body.staffId === "string" && body.staffId
        ? body.staffId
        : request.nextUrl.searchParams.get("staff");

    let staff: { id: string; name: string } | null = null;
    if (requestedStaffId) {
      staff = await prisma.barberStaff.findFirst({
        where: { id: requestedStaffId, barbershopId },
        select: { id: true, name: true },
      });
    }

    const messageText = buildCheckInMessage(
      barbershop.currentBoxCode,
      staff?.name || null
    );

    const { reply, visitId } = await performCheckIn({
      barbershop,
      customer,
      messageText,
      channel: "web",
      explicitStaffId: staff?.id || null,
    });

    // En web no mostramos el "Avisándole a tu barbero..." (mensaje largo):
    // el dashboard ya recibe la solicitud y el chat muestra el código enviado.
    void reply;

    return NextResponse.json({
      success: true,
      userMessage: messageText,
      visitId,
      customer: {
        name:
          customer.name ||
          customer.profiles[0]?.name ||
          "Cliente",
        whatsapp: customer.whatsapp,
      },
    });
  } catch (error) {
    console.error("[POST /api/webchat/:id/checkin] Error:", error);
    return NextResponse.json(
      { error: "No se pudo registrar tu check-in. Intenta de nuevo." },
      { status: 500 }
    );
  }
}
