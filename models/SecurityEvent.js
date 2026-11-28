import mongoose from "mongoose";

const securityEventSchema = new mongoose.Schema({
  type: {
    type: String,
    enum: ["RATE_LIMIT", "SESSION_REPLACED", "REPEATED_SESSION_TAKEOVER"],
    required: true,
  },

  severity: {
    type: String,
    enum: ["info", "attack"],
    default: "info",
  },

  email: {
    type: String,
    default: null,
  },

  ip: {
    type: String,
    default: null,
  },

  userAgent: {
    type: String,
    default: null,
  },

  message: {
    type: String,
    default: null,
  },

  createdAt: {
    type: Date,
    default: Date.now,
  },
});

securityEventSchema.index({ type: 1, email: 1, createdAt: -1 });

const SecurityEvent = mongoose.model("SecurityEvent", securityEventSchema);
export default SecurityEvent;
