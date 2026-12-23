import { SignJWT, jwtVerify } from "jose";

const JWT_SECRET = new TextEncoder().encode(
  process.env.JWT_SECRET || "JWT_SECRET_SUPER_CONFIDENCIAL_DESARROLLO_LOCAL"
);

export interface WebChatTokenPayload {
  barbershopId: string;
  customerId: string;
}

export async function signWebChatToken(payload: WebChatTokenPayload): Promise<string> {
  return new SignJWT({
    scope: "webchat",
    barbershopId: payload.barbershopId,
    customerId: payload.customerId,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("12h")
    .sign(JWT_SECRET);
}

export async function verifyWebChatToken(
  token: string | null | undefined
): Promise<WebChatTokenPayload | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, JWT_SECRET);
    if (payload.scope !== "webchat") return null;
    const barbershopId = payload.barbershopId;
    const customerId = payload.customerId;
    if (typeof barbershopId !== "string" || typeof customerId !== "string") return null;
    return { barbershopId, customerId };
  } catch {
    return null;
  }
}
