import "dotenv/config";
import { rateLimit } from "express-rate-limit";
import SecurityEvent from "../models/SecurityEvent.js";
import { raiseAttack } from "../services/securityState.js";
import { cleanIp } from "../utils/ip.js";

const RATE_LIMIT_MAX = Number(process.env.RATE_LIMIT_MAX) || 20;
const RATE_LIMIT_WINDOW_MS = Number(process.env.RATE_LIMIT_WINDOW_MS) || 10000;

// ip -> time the last SecurityEvent was written, so a flood writes only one row per window.
const lastPersisted = new Map();

function prunePersisted(now) {
  for (const [ip, at] of lastPersisted) {
    if (now - at > RATE_LIMIT_WINDOW_MS * 2) lastPersisted.delete(ip);
  }
}

// The admin panel must stay readable while this device is being rate-limited,
// otherwise a flood from the demo laptop hides the alarm it just triggered.
// These routes are already authenticated and admin-only.
const SECURITY_PREFIX = "/api/security";

function isSecurityRoute(req) {
  return req.originalUrl.split("?")[0].startsWith(SECURITY_PREFIX);
}

export const apiLimiter = rateLimit({
  windowMs: RATE_LIMIT_WINDOW_MS,
  limit: RATE_LIMIT_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  // CORS preflights are already answered before this runs; never count them.
  skip: (req) => req.method === "OPTIONS" || isSecurityRoute(req),
  handler: (req, res) => {
    const ip = cleanIp(req.ip);
    const userAgent = req.headers["user-agent"] || null;
    const now = Date.now();
    const message = `Rate limit exceeded from ${ip}`;

    // Every blocked request restarts the alarm timer.
    raiseAttack({ type: "RATE_LIMIT", hwCode: "R", ip, userAgent, message, persist: false });

    prunePersisted(now);
    const last = lastPersisted.get(ip);
    if (!last || now - last >= RATE_LIMIT_WINDOW_MS) {
      lastPersisted.set(ip, now);
      SecurityEvent.create({ type: "RATE_LIMIT", severity: "attack", ip, userAgent, message }).catch(
        (err) => console.error("[security] could not persist rate limit event:", err.message)
      );
    }

    res.status(429).json({
      code: "RATE_LIMITED",
      message: "Too many requests. Please slow down.",
    });
  },
});

export default apiLimiter;
