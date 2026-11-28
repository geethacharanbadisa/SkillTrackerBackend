import jwt from "jsonwebtoken";
import User from "../models/User.js";

const LAST_SEEN_INTERVAL_MS = 10000;

export default async function authMiddleware(req, res, next) {
  const token = req.headers.authorization?.split(" ")[1];

  if (!token) {
    return res.status(401).json({ message: "No token, unauthorized" });
  }

  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET);
  } catch (error) {
    return res.status(403).json({ message: "Invalid token" });
  }

  try {
    // Tokens issued before single-session support have no sid.
    if (!decoded.sid) {
      return res
        .status(401)
        .json({ code: "SESSION_INVALID", message: "Session is no longer valid. Please log in again." });
    }

    const user = await User.findById(decoded.id);
    if (!user) {
      return res.status(401).json({ code: "USER_NOT_FOUND", message: "User no longer exists." });
    }

    if (!user.sessionId) {
      return res.status(401).json({ code: "SESSION_ENDED", message: "You have been logged out." });
    }

    if (user.sessionId !== decoded.sid) {
      return res.status(401).json({
        code: "SESSION_REPLACED",
        message: "You were signed out because your account signed in on another device.",
      });
    }

    req.user = { id: String(user._id), email: user.email, sid: user.sessionId };
    req.dbUser = user;

    const now = Date.now();
    if (!user.lastSeen || now - user.lastSeen.getTime() > LAST_SEEN_INTERVAL_MS) {
      // Fire and forget: never slow a request down for a heartbeat timestamp.
      User.updateOne({ _id: user._id }, { lastSeen: new Date() }).catch(() => {});
    }

    next();
  } catch (error) {
    return res.status(500).json({ message: "Auth check failed" });
  }
}
