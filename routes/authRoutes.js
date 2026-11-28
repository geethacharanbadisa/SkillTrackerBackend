import express from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { randomUUID } from "node:crypto";

import User from "../models/User.js";
import SecurityEvent from "../models/SecurityEvent.js";
import authMiddleware from "../middleware/authMiddleware.js";
import { isAdminEmail } from "../middleware/adminMiddleware.js";
import { raiseAttack } from "../services/securityState.js";
import { cleanIp } from "../utils/ip.js";

const router = express.Router();

const SESSION_ACTIVE_WINDOW_MS = Number(process.env.SESSION_ACTIVE_WINDOW_MS) || 120000;
const SESSION_TAKEOVER_THRESHOLD = Number(process.env.SESSION_TAKEOVER_THRESHOLD) || 3;
const SESSION_TAKEOVER_WINDOW_MS = Number(process.env.SESSION_TAKEOVER_WINDOW_MS) || 300000;

// A previous session that was still alive when it got replaced counts as a takeover.
async function recordSessionReplaced({ email, ip, userAgent }) {
  const message = `Session replaced for ${email}`;

  await SecurityEvent.create({
    type: "SESSION_REPLACED",
    severity: "info",
    email,
    ip,
    userAgent,
    message,
  });

  const since = new Date(Date.now() - SESSION_TAKEOVER_WINDOW_MS);
  const count = await SecurityEvent.countDocuments({
    type: "SESSION_REPLACED",
    email,
    createdAt: { $gte: since },
  });

  if (count >= SESSION_TAKEOVER_THRESHOLD) {
    raiseAttack({
      type: "REPEATED_SESSION_TAKEOVER",
      hwCode: "S",
      email,
      ip,
      userAgent,
      message: `Repeated session takeover for ${email} (${count} replaced sessions in ${Math.round(
        SESSION_TAKEOVER_WINDOW_MS / 60000
      )} min)`,
    });
  }
}

// SIGNUP
router.post("/signup", async (req, res) => {
  const { email, password } = req.body;

  try {
    // Check existing user
    const existing = await User.findOne({ email });
    if (existing) return res.status(400).json({ message: "Email already exists" });

    // Hash password
    const hashed = await bcrypt.hash(password, 10);

    // Create user
    const user = await User.create({
      email,
      password: hashed,
    });

    // Never leak the password hash.
    res.json({ message: "Signup successful", user: { id: user._id, email: user.email } });
  } catch (error) {
    res.status(500).json({ error: "Signup failed" });
  }
});

// LOGIN
router.post("/login", async (req, res) => {
  const { email, password } = req.body;
  const ip = cleanIp(req.ip);
  const userAgent = req.headers["user-agent"] || null;

  try {
    const user = await User.findOne({ email });
    if (!user)
      return res.status(400).json({ message: "Invalid credentials" });

    const passwordMatch = await bcrypt.compare(password, user.password);
    if (!passwordMatch)
      return res.status(400).json({ message: "Invalid credentials" });

    // Replace the session atomically and keep the previous one to inspect it.
    const sessionId = randomUUID();
    const previous = await User.findOneAndUpdate(
      { _id: user._id },
      { sessionId, lastSeen: new Date() },
      { returnDocument: "before" }
    );

    // Make token
    const token = jwt.sign(
      { id: user._id, email: user.email, sid: sessionId },
      process.env.JWT_SECRET,
      { expiresIn: "7d" }
    );

    const isAdmin = isAdminEmail(user.email);

    res.json({ message: "Login ok", token, email: user.email, isAdmin });

    // After the response: a live previous session means another device was kicked out.
    const wasActive =
      previous?.sessionId &&
      previous?.lastSeen &&
      Date.now() - previous.lastSeen.getTime() <= SESSION_ACTIVE_WINDOW_MS;

    if (wasActive) {
      recordSessionReplaced({ email: user.email, ip, userAgent }).catch((err) =>
        console.error("[security] session takeover check failed:", err.message)
      );
    }
  } catch (error) {
    res.status(500).json({ error: "Login failed" });
  }
});

// LOGOUT — unset the session so a later login elsewhere is not a takeover.
router.post("/logout", authMiddleware, async (req, res) => {
  try {
    await User.updateOne({ _id: req.user.id }, { $unset: { sessionId: 1, lastSeen: 1 } });
    res.json({ message: "Logged out" });
  } catch (error) {
    res.status(500).json({ message: "Logout failed" });
  }
});

// ME — heartbeat used by the frontend while a user is signed in.
router.get("/me", authMiddleware, (req, res) => {
  res.json({ email: req.user.email, isAdmin: isAdminEmail(req.user.email) });
});

export default router;
