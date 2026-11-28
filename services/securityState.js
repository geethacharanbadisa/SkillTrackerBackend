import "dotenv/config";
import SecurityEvent from "../models/SecurityEvent.js";
import { sendCommand, isConnected } from "./arduino.js";

const ALERT_CLEAR_MS = Number(process.env.ALERT_CLEAR_MS) || 30000;

let attackUntil = 0;
let attackSince = null;
let attackReason = null;
let attackMessage = "";
let clearTimer = null;

function clearAttack() {
  attackUntil = 0;
  attackSince = null;
  attackReason = null;
  attackMessage = "";
  sendCommand("N");
}

// Every attack restarts the quiet timer; failures here must never break a request.
export function raiseAttack({
  type = "RATE_LIMIT",
  hwCode = "R",
  email = null,
  ip = null,
  userAgent = null,
  message = "",
  persist = true,
} = {}) {
  const now = Date.now();

  try {
    if (now >= attackUntil) attackSince = new Date(now); // new attack episode
    attackUntil = now + ALERT_CLEAR_MS;
    attackReason = type;
    attackMessage = message;

    sendCommand(hwCode);

    if (clearTimer) clearTimeout(clearTimer);
    clearTimer = setTimeout(clearAttack, ALERT_CLEAR_MS);

    if (persist) {
      SecurityEvent.create({ type, severity: "attack", email, ip, userAgent, message }).catch((err) =>
        console.error("[security] could not persist event:", err.message)
      );
    }
  } catch (err) {
    console.error("[security] raiseAttack failed:", err.message);
  }
}

export function getStatus() {
  const now = Date.now();
  const attacking = now < attackUntil;

  return {
    state: attacking ? "ATTACK" : "NORMAL",
    reason: attacking ? attackReason : null,
    message: attacking ? attackMessage : "No attack detected",
    since: attackSince ? attackSince.toISOString() : null,
    clearsInMs: attacking ? attackUntil - now : 0,
    arduinoConnected: isConnected(),
  };
}

export default { raiseAttack, getStatus };
