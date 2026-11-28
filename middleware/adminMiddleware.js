import "dotenv/config";

export function isAdminEmail(email) {
  const admins = String(process.env.ADMIN_EMAILS || "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);

  return admins.includes(String(email || "").trim().toLowerCase());
}

// Runs after authMiddleware, which fills req.user.email from the database,
// so a forged token claim cannot grant admin access.
export default function adminMiddleware(req, res, next) {
  if (!req.user || !isAdminEmail(req.user.email)) {
    return res.status(403).json({ code: "FORBIDDEN", message: "Admin access required" });
  }
  next();
}
