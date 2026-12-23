import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { verifyWebChatToken } from "@/lib/webchat-token";
import { getWebChatState } from "@/lib/webchat-state";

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

    // Modo ligero: solo 1 consulta a la DB. Se usa mientras el check-in está
    // PENDING para reducir carga e invocaciones en Vercel.
    if (request.nextUrl.searchParams.get("light") === "1") {
      const visit = await prisma.barberVisit.findFirst({
        where: { customerId: payload.customerId, barbershopId },
        orderBy: { createdAt: "desc" },
        select: { id: true, status: true },
      });
      return NextResponse.json({
        hasVisit: !!visit,
        visitId: visit?.id ?? null,
        status: visit?.status ?? null,
      });
    }

    const state = await getWebChatState(barbershopId, payload.customerId);
    if (!state) {
      return NextResponse.json({ error: "Sesión inválida" }, { status: 404 });
    }

    return NextResponse.json(state);
  } catch (error) {
    console.error("[GET /api/webchat/:id/status] Error:", error);
    return NextResponse.json(
      { error: "Error interno del servidor" },
      { status: 500 }
    );
  }
}
