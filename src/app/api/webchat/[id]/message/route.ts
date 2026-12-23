import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { verifyWebChatToken } from "@/lib/webchat-token";
import { processCustomerReply } from "@/lib/checkin-flow";
import { getWebChatState } from "@/lib/webchat-state";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: barbershopId } = await params;

    let body: { token?: unknown; text?: unknown };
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

    const messageText =
      typeof body.text === "string" ? body.text.trim().slice(0, 500) : "";
    if (!messageText) {
      return NextResponse.json({ error: "Escribe un mensaje." }, { status: 400 });
    }

    const [barbershop, customer, latestVisit] = await Promise.all([
      prisma.barbershop.findUnique({ where: { id: barbershopId } }),
      prisma.barberCustomer.findFirst({
        where: { id: payload.customerId, barbershopId },
        include: { profiles: true },
      }),
      prisma.barberVisit.findFirst({
        where: { customerId: payload.customerId, barbershopId },
        orderBy: { createdAt: "desc" },
        select: { id: true, status: true, rating: true },
      }),
    ]);

    if (!barbershop || !customer) {
      return NextResponse.json({ error: "Sesión inválida" }, { status: 404 });
    }

    const { reply } = await processCustomerReply({
      barbershop,
      customer,
      messageText,
      latestVisit,
    });

    const state = await getWebChatState(barbershopId, customer.id);

    return NextResponse.json({
      success: true,
      replies: reply ? [reply] : [],
      sessionState: state?.sessionState || customer.sessionState,
      state,
    });
  } catch (error) {
    console.error("[POST /api/webchat/:id/message] Error:", error);
    return NextResponse.json(
      { error: "Error interno del servidor" },
      { status: 500 }
    );
  }
}
