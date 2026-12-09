import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { pickValidPhone } from "@/lib/phone";

export const dynamic = "force-dynamic";

/**
 * Check-in dinámico (QR permanente) — REDIRECT PURO a WhatsApp.
 *
 * El QR impreso o en pantalla apunta SIEMPRE a:
 *   https://www.barberosplus.com/c/{barbershopId}[?staff={staffId}]
 *
 * Al escanear, esta ruta lee en tiempo real el código de caja ACTUAL (dinámico)
 * y redirige de inmediato a WhatsApp con el mensaje ya escrito:
 *   "Hola, mi código de caja es XXXX[. Me atendió Nombre]"
 *
 * No renderiza ninguna página: es un 302 directo a WhatsApp.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const staffId = request.nextUrl.searchParams.get("staff");

    if (!id) {
      return NextResponse.redirect(new URL("/", request.url));
    }

    const barbershop = await prisma.barbershop.findUnique({
      where: { id },
      select: {
        id: true,
        currentBoxCode: true,
        whatsappConnected: true,
        whatsappNumber: true,
      },
    });

    if (!barbershop) {
      return NextResponse.redirect(new URL("/", request.url));
    }

    const phone = pickValidPhone(barbershop.whatsappConnected, barbershop.whatsappNumber);
    if (!phone) {
      return NextResponse.redirect(new URL("/", request.url));
    }

    let message = `Hola, mi código de caja es ${barbershop.currentBoxCode}`;

    if (staffId) {
      const staff = await prisma.barberStaff.findFirst({
        where: { id: staffId, barbershopId: barbershop.id },
        select: { name: true },
      });
      if (staff) {
        message += `. Me atendió ${staff.name}`;
      }
    }

    return NextResponse.redirect(`https://wa.me/${phone}?text=${encodeURIComponent(message)}`, {
      status: 302,
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  } catch (error) {
    console.error("[GET /c/:id] Error:", error);
    return NextResponse.redirect(new URL("/", request.url));
  }
}
