import { NextRequest, NextResponse } from "next/server";
import sharp from "sharp";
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

    const bytes = Buffer.from(match[2], "base64");

    // WhatsApp Cloud API acepta JPEG/PNG en imágenes de cabecera. Convertimos
    // cualquier formato (incluido webp) a JPEG optimizado para que Meta pueda
    // descargarla sin problemas y con un tamaño razonable.
    const normalizedImage = await sharp(bytes)
      .rotate()
      .resize({ width: 800, height: 800, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 82 })
      .toBuffer();

    return new NextResponse(new Uint8Array(normalizedImage), {
      status: 200,
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "public, max-age=300",
      },
    });
  } catch (error) {
    console.error("[GET /api/webchat/:id/staff-photo/:staffId] Error:", error);
    return new NextResponse(null, { status: 500 });
  }
}
