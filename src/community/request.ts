import type { Request } from "express";
export const getClientIp = (req: Request) =>
    req.ip || req.socket.remoteAddress || "unknown";
export const getRequestRegion = (_req: Request): string | null => null;
export const extractVisitorFingerprint = (req: Request, _ip?: string) => ({
    deviceId: undefined as string | undefined,
    macAddress: undefined as string | undefined,
    userAgent: (req.get("user-agent") ?? "").slice(0, 300),
});
