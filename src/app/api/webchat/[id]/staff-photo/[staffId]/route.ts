import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

/**
 * Sirve la foto de un técnico del negocio como imagen binaria.
 * Evita mandar base64 gigantes dentro del JSON de estado del chat web.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; staffId: string }> }
) {
  try {
    const { id: barbershopId, staffId } = await params;
    const staff = await prisma.barberStaff.findFirst({
      where: { id: staffId, barbershopId },
      select: { photoUrl: true },
    });

    if (!staff?.photoUrl) {
      return new NextResponse(null, { status: 404 });
    }

    const photoUrl = staff.photoUrl;
    if (photoUrl.startsWith("http://") || photoUrl.startsWith("https://")) {
      return NextResponse.redirect(photoUrl);
    }

    const match = photoUrl.match(/^data:([^;]+);base64,([\s\S]+)$/);
    if (!match) {
      return new NextResponse(null, { status: 404 });
    }

    const mime = match[1];
    const bytes = Buffer.from(match[2], "base64");

    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": mime,
        "Cache-Control": "public, max-age=300",
      },
    });
  } catch (error) {
    console.error("[GET /api/webchat/:id/staff-photo/:staffId] Error:", error);
    return new NextResponse(null, { status: 500 });
  }
}
