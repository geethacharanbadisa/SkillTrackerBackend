// Hardware-free checks for services/arduino.js.
// Run with: npm run arduino:test
// (uses scripts/mock-register.mjs to swap "serialport" for an in-memory mock)

process.env.ARDUINO_ENABLED = "true";
process.env.ARDUINO_PORT = ""; // force auto-detect
process.env.ARDUINO_BAUD = "9600";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let failures = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"} | ${name}${detail ? ` | ${detail}` : ""}`);
  if (!ok) failures++;
}

// Capture warnings so "logged only once" can be asserted.
const warnings = [];
const realWarn = console.warn;
console.warn = (...args) => {
  warnings.push(args.join(" "));
  realWarn(...args);
};
const notAvailableWarnings = () => warnings.filter((line) => line.includes("not available")).length;

const { mockState, SerialPort } = await import("./mock-serialport.mjs");
const arduino = await import("../services/arduino.js");

// ---------------------------------------------------------------- (f) no board
console.log("--- missing board ---");
mockState.list = [];
arduino.startArduino();
await sleep(500);

check("missing port never throws", true);
check("missing port is not connected", arduino.isConnected() === false);
check("missing port warns exactly once", notAvailableWarnings() === 1, `warnings=${notAvailableWarnings()}`);

// The retry loop runs every 5 s; one more attempt must stay silent.
await sleep(5300);
check("retry does not repeat the warning", notAvailableWarnings() === 1, `warnings=${notAvailableWarnings()}`);

// --------------------------------------------------- (e) auto-detect filtering
console.log("--- auto-detect ---");
mockState.list = [
  { path: "COM1", vendorId: "ABCD", manufacturer: "Generic Serial Adapter" },
  { path: "COM3", vendorId: "2341", manufacturer: "Arduino LLC" },
  { path: "COM4", vendorId: "1A86", manufacturer: "wch.cn" },
  { path: "COM5", vendorId: "0000", manufacturer: "Arduino Compatible Board" },
];

// Wait for the 5 s retry to pick the board up.
let opened = null;
for (let i = 0; i < 70; i++) {
  opened = mockState.created.find((p) => p.isOpen) || null;
  if (opened) break;
  await sleep(200);
}
check("auto-detect finds the Arduino port", opened?.path === "COM3", `picked=${opened?.path}`);
check(
  "auto-detect ignores unrelated ports",
  mockState.created.every((p) => p.path === "COM3"),
  `opened=${mockState.created.map((p) => p.path).join(",")}`
);

// ------------------------------------------- (a) silence during the 2 s reset
const openedAt = opened.openedAt;
check(
  "nothing written during the 2 s reset window",
  opened.writes.length === 0 && Date.now() - openedAt < 2000,
  `writes=${JSON.stringify(opened.writes)} after=${Date.now() - openedAt}ms`
);

// --------------------------------------------- (b) desired state after 2 s
for (let i = 0; i < 40; i++) {
  if (opened.writes.length > 0) break;
  await sleep(100);
}
const resetElapsed = opened.writeTimes[0] - openedAt;
check("desired state sent after the reset wait", opened.writes[0] === "N", `writes=${JSON.stringify(opened.writes)}`);
check("reset wait is at least 2 s", resetElapsed >= 1950 && resetElapsed <= 2600, `${resetElapsed}ms`);
check("connected after a successful open", arduino.isConnected() === true);

// ------------------------------------- (c) single bytes, no newline, in order
console.log("--- protocol bytes ---");
arduino.sendCommand("R");
arduino.sendCommand("S");
arduino.sendCommand("N");

check("R, S, N are written in order", opened.writes.join("") === "NRS" + "N", `writes=${JSON.stringify(opened.writes)}`);
check(
  "every command is one byte with no newline",
  opened.writes.every((w) => w.length === 1 && !w.includes("\n") && !w.includes("\r")),
  JSON.stringify(opened.writes)
);
check("repeated identical command is not resent", (() => {
  const before = opened.writes.length;
  arduino.sendCommand("N");
  return opened.writes.length === before;
})());

// ------------------------------------------ (d) unplug, replug, resend state
console.log("--- unplug / replug ---");
arduino.sendCommand("S");
check("S is the desired state before unplug", opened.writes.at(-1) === "S");

opened.simulateUnplug();
await sleep(200);
check("unplug marks the board disconnected", arduino.isConnected() === false);

// While disconnected commands are only logged, the desired state is remembered.
arduino.sendCommand("R");
check("command while unplugged is not written", opened.writes.at(-1) === "S");
arduino.sendCommand("S");

let reopened = null;
for (let i = 0; i < 90; i++) {
  reopened = mockState.created.find((p) => p !== opened && p.isOpen) || null;
  if (reopened && reopened.writes.length > 0) break;
  await sleep(200);
}
check("reconnects after the unplug", Boolean(reopened), `ports=${mockState.created.length}`);
check("re-sends the last desired state", reopened?.writes[0] === "S", `writes=${JSON.stringify(reopened?.writes)}`);

// ------------------------------------------------------ shutdown sends normal
console.log("--- shutdown ---");
const beforeStop = reopened ? reopened.writes.length : 0;
await arduino.stopArduino({ reason: "test" });
const lastWrites = reopened ? reopened.writes.slice(beforeStop) : [];
check("shutdown sends N", lastWrites[0] === "N", `writes=${JSON.stringify(lastWrites)}`);
check("shutdown closes the port", reopened?.isOpen === false);

// A second stop must be a no-op, not a hang.
const stopStart = Date.now();
await arduino.stopArduino({ reason: "test" });
check("second shutdown returns immediately", Date.now() - stopStart < 200);

console.warn = realWarn;
check("mock class is a stand-in (sanity)", typeof SerialPort.list === "function");

console.log(`--- ${failures === 0 ? "ALL CHECKS PASSED" : `${failures} CHECK(S) FAILED`} ---`);
process.exit(failures === 0 ? 0 : 1);
