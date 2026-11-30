#!/usr/bin/env node
// Wiring check for the alarm, with no MongoDB and no web app.
// Usage: node scripts/hardware-test.mjs
// Sends N, R, S, N five seconds apart and prints what it does at every step.

import "dotenv/config";
import { SerialPort } from "serialport";

const BAUD = Number(process.env.ARDUINO_BAUD) || 9600;
const CONFIGURED_PORT = String(process.env.ARDUINO_PORT || "").trim();
const STEP_MS = 5000;
const OPEN_WAIT_MS = 2000; // the Uno resets when the port opens
const VENDOR_IDS = ["2341", "2a03", "1a86", "0403", "10c4"];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function detectPort() {
  const ports = await SerialPort.list();
  const match = ports.find(
    (p) =>
      VENDOR_IDS.includes(String(p.vendorId || "").toLowerCase()) ||
      /arduino/i.test(String(p.manufacturer || ""))
  );
  return match?.path || null;
}

async function main() {
  const path = CONFIGURED_PORT || (await detectPort());

  if (!path) {
    console.error("[hardware] No Arduino found. Set ARDUINO_PORT (e.g. COM3) or plug the board in.");
    console.error("[hardware] Ports seen:", JSON.stringify(await SerialPort.list(), null, 2));
    process.exit(1);
  }

  console.log(`[hardware] Opening ${path} @ ${BAUD} baud`);

  const port = new SerialPort({ path, baudRate: BAUD, autoOpen: false });

  await new Promise((resolve, reject) => {
    port.open((err) => (err ? reject(err) : resolve()));
  });

  console.log(`[hardware] Port open. Waiting ${OPEN_WAIT_MS}ms for the board to boot...`);
  await sleep(OPEN_WAIT_MS);

  const steps = [
    ["N", "NORMAL: LCD 'NO ATTACK' / 'System normal', buzzer off"],
    ["R", "ATTACK: LCD 'ATTACK DETECTED' / 'RATE LIMIT', buzzer pulsing 400ms"],
    ["S", "ATTACK: LCD 'ATTACK DETECTED' / 'SESSION TAKEOVER', buzzer pulsing 400ms"],
    ["N", "NORMAL again: buzzer must stop at once, LCD back to 'NO ATTACK'"],
  ];

  for (const [byte, expectation] of steps) {
    console.log(`[hardware] -> "${byte}"  (${expectation})`);
    await new Promise((resolve) => port.write(byte, () => resolve()));
    console.log("[hardware] sent; watch the board");
    await sleep(STEP_MS);
  }

  await new Promise((resolve) => port.write("N", () => resolve()));
  await sleep(200);
  await new Promise((resolve) => port.close(() => resolve()));

  console.log("[hardware] Done. Board left in NORMAL and the port is released.");
}

main().catch((err) => {
  console.error(`[hardware] Failed: ${err.message}`);
  console.error("[hardware] Is the Arduino IDE Serial Monitor still open? Only one program can own the port.");
  process.exit(1);
});
