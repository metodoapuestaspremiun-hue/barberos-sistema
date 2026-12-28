import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getEvolutionInstanceDetails } from "@/lib/evolution";
import { sanitizePhone } from "@/lib/phone";

export async function GET(request: NextRequest) {
  try {
    const barbershopId = request.headers.get("x-barbershop-id");
    if (!barbershopId) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }

    const barbershop = await prisma.barbershop.findUnique({
      where: { id: barbershopId },
      select: {
        evolutionInstance: true,
        connectionStatus: true,
        whatsappConnected: true,
        whatsappNumber: true,
        whatsappProvider: true,
        zernioAccountId: true,
        vertical: true,
        customTerms: true,
      },
    });

    if (!barbershop) {
      return NextResponse.json({ error: "Negocio no encontrado" }, { status: 404 });
    }

    if (barbershop.whatsappProvider === "ZERNIO") {
      // Para barberías en Zernio no consultamos Evolution (ni mostramos QR).
      // El estado se actualiza por el cron de conexiones y los webhooks.
      const internalStatus = barbershop.connectionStatus || "DISCONNECTED";
      return NextResponse.json({
        status: internalStatus,
        whatsappConnected:
          sanitizePhone(barbershop.whatsappConnected) ||
          sanitizePhone(barbershop.whatsappNumber),
        barbershopId,
        vertical: barbershop.vertical,
        customTerms: barbershop.customTerms,
        provider: "ZERNIO",
      });
    }

    // Consultar el estado real y el número conectado directo de Evolution API
    const realDetails = await getEvolutionInstanceDetails(barbershop.evolutionInstance);

    // Mapear estado al enum interno
    let internalStatus = "DISCONNECTED";
    if (realDetails.state === "open" || realDetails.state === "connected") {
      internalStatus = "CONNECTED";
    } else if (realDetails.state === "connecting" || realDetails.state === "qrcode") {
      internalStatus = "WAITING_QR";
    }

    const newConnectedPhone =
      sanitizePhone(realDetails.ownerPhone) ||
      (internalStatus === "CONNECTED" ? sanitizePhone(barbershop.whatsappConnected) : null);

    // Sincronizar en DB si difiere el estado o el número conectado
    const shouldUpdateStatus = internalStatus !== barbershop.connectionStatus;
    const shouldUpdatePhone = newConnectedPhone && newConnectedPhone !== barbershop.whatsappConnected;

    if (shouldUpdateStatus || shouldUpdatePhone) {
      await prisma.barbershop.update({
        where: { id: barbershopId },
        data: {
          connectionStatus: internalStatus,
          ...(newConnectedPhone ? { whatsappConnected: newConnectedPhone } : {}),
        },
      });
    }

    return NextResponse.json({
      status: internalStatus,
      whatsappConnected: newConnectedPhone || barbershop.whatsappConnected,
      barbershopId: barbershopId,
      vertical: barbershop.vertical,
      customTerms: barbershop.customTerms,
      provider: barbershop.whatsappProvider || "EVOLUTION",
    });
  } catch (error) {
    console.error("[GET /api/barbershop/status] Error:", error);
    return NextResponse.json({ error: "Error interno del servidor" }, { status: 500 });
  }
}
