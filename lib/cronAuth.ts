import { safeEqual } from "./billing";

/** Is this request from our own scheduler (or an operator) holding CRON_SECRET? Never true while the secret is unset. */
export function isCronRequest(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  return !!secret && safeEqual(req.headers.get("authorization") ?? "", `Bearer ${secret}`);
}
