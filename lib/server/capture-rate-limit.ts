import { requestIp } from "@/lib/server/request-ip";

export const rateLimitKey = (req: Request, scope = "log:propose"): string =>
  `${scope}:ip:${requestIp(req)}`;
