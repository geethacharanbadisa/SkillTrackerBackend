import "dotenv/config";
import { SerialPort } from "serialport";

const BAUD = Number(process.env.ARDUINO_BAUD) || 9600;
const ENABLED = String(process.env.ARDUINO_ENABLED ?? "true").toLowerCase() !== "false";
const CONFIGURED_PORT = String(process.env.ARDUINO_PORT || "").trim();

const RETRY_MS = 5000;
const RESET_WAIT_MS = 2000; // an Uno reboots when the port opens
const CLOSE_TIMEOUT_MS = 300;
const SHUTDOWN_N_DELAY_MS = 50;

// Arduino SA, Arduino LLC, CH340, FTDI, Silicon Labs CP210x
const VENDOR_IDS = ["2341", "2a03", "1a86", "0403", "10c4"];

let port = null;
let connected = false;
let connecting = false;
let retryTimer = null;
let warned = false;
let signalsRegistered = false;

// The state the hardware should be showing. Re-sent after every reconnect.
let desired = "N";
let lastSent = null;

export function isConnected() {
  return connected;
}

async function detectPort() {
  const ports = await SerialPort.list();
  const match = ports.find(
    (p) =>
      VENDOR_IDS.includes(String(p.vendorId || "").toLowerCase()) ||
      /arduino/i.test(String(p.manufacturer || ""))
  );
  return match?.path || null;
}

function write(command) {
  if (!port || !connected) return;
  try {
    lastSent = command;
    port.write(command, (err) => {
      if (err) onDisconnect(err.message);
    });
  } catch (err) {
    onDisconnect(err.message);
  }
}

function onDisconnect(reason) {
  if (!connected && !port) return;

  connected = false;
  lastSent = null;

  const dead = port;
  port = null;
  if (dead) {
    try {
      dead.removeAllListeners();
      if (dead.isOpen) dead.close(() => {});
    } catch {
      // already gone
    }
  }

  console.warn(
    `[arduino] disconnected (${reason}). Site keeps working; retrying every ${RETRY_MS / 1000}s.`
  );
}

async function connect() {
  if (!ENABLED || connecting || connected) return;
  connecting = true;

  let candidate = null;
  try {
    const path = CONFIGURED_PORT || (await detectPort());
    if (!path) throw new Error("no Arduino-compatible port found");

    candidate = new SerialPort({ path, baudRate: BAUD, autoOpen: false });
    await new Promise((resolve, reject) => {
      candidate.open((err) => (err ? reject(err) : resolve()));
    });

    // Wait out the Uno bootloader reset before sending anything.
    await new Promise((resolve) => setTimeout(resolve, RESET_WAIT_MS));
    if (!candidate.isOpen) throw new Error("port closed during startup");

    port = candidate;
    connected = true;
    warned = false;
    lastSent = null;

    port.on("close", () => onDisconnect("port closed"));
    port.on("error", (err) => onDisconnect(err.message));

    console.log(`[arduino] connected on ${path} @ ${BAUD} baud`);

    // Restore the current alarm state after the reset.
    write(desired);
  } catch (err) {
    if (candidate && candidate.isOpen) {
      try {
        candidate.close(() => {});
      } catch {
        // already gone
      }
    }
    port = null;
    connected = false;

    if (!warned) {
      warned = true;
      console.warn(
        `[arduino] not available (${err.message}). Site keeps working; retrying every ${RETRY_MS / 1000}s.`
      );
    }
  } finally {
    connecting = false;
  }
}

// One character per command, no newline: N normal, R rate limit, S session, A/I generic attack, C normal.
export function sendCommand(command) {
  const cmd = String(command || "").trim().slice(0, 1).toUpperCase();
  if (!cmd) return;
  if (cmd === desired) return; // nothing changed, do not spam the port
  desired = cmd;

  if (!ENABLED || !connected || !port) {
    console.log(`[arduino] would send ${cmd}`);
    return;
  }

  write(cmd);
}

function closePort(target) {
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };

    // Never hang: a stuck or unplugged port resolves anyway.
    const guard = setTimeout(done, CLOSE_TIMEOUT_MS);
    if (guard.unref) guard.unref();

    try {
      target.close(() => {
        clearTimeout(guard);
        done();
      });
    } catch {
      clearTimeout(guard);
      done();
    }
  });
}

/**
 * Put the board back in NORMAL, release the COM port and resolve.
 * The alarm state lives in the backend, so exiting while the board shows
 * ATTACK would leave it buzzing and keep the port locked for the next run.
 */
export async function stopArduino({ reason = "shutdown" } = {}) {
  if (retryTimer) {
    clearInterval(retryTimer);
    retryTimer = null;
  }

  const open = port;
  port = null;
  connected = false;

  if (!open) return;

  try {
    if (open.isOpen) {
      open.write("N", () => {});
      // Give the byte a moment to leave before the port closes.
      await new Promise((resolve) => setTimeout(resolve, SHUTDOWN_N_DELAY_MS));
    }
  } catch {
    // board already gone
  }

  try {
    open.removeAllListeners();
  } catch {
    // ignore
  }

  await closePort(open);
  console.log(`[arduino] closed on ${reason}`);
}

function registerSignalHandlers() {
  if (signalsRegistered) return;
  signalsRegistered = true;

  // SIGUSR2 is nodemon's restart signal; SIGINT/SIGTERM cover Ctrl+C and kill.
  for (const signal of ["SIGINT", "SIGTERM", "SIGUSR2"]) {
    process.once(signal, () => {
      stopArduino({ reason: signal })
        .catch(() => {})
        .finally(() => process.exit(0));
    });
  }
}

export function startArduino() {
  registerSignalHandlers();

  if (!ENABLED) {
    console.log("[arduino] disabled (ARDUINO_ENABLED=false); commands will only be logged");
    return;
  }
  if (retryTimer) return;

  connect();
  retryTimer = setInterval(() => {
    if (!connected) connect();
  }, RETRY_MS);
}

export default { sendCommand, isConnected, startArduino, stopArduino };
