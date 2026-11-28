import express from "express";

import SecurityEvent from "../models/SecurityEvent.js";
import authMiddleware from "../middleware/authMiddleware.js";
import adminMiddleware from "../middleware/adminMiddleware.js";
import { getStatus } from "../services/securityState.js";

const router = express.Router();

// Current alarm state (used by the admin panel every 3s).
router.get("/status", authMiddleware, adminMiddleware, (req, res) => {
  res.json(getStatus());
});

// Latest security events, newest first.
router.get("/events", authMiddleware, adminMiddleware, async (req, res) => {
  try {
    const requested = Number.parseInt(req.query.limit, 10);
    const limit = Number.isNaN(requested) ? 50 : Math.min(Math.max(requested, 1), 200);

    const events = await SecurityEvent.find().sort({ createdAt: -1 }).limit(limit).lean();
    res.json(events);
  } catch (error) {
    res.status(500).json({ message: "Error loading security events" });
  }
});

export default router;
