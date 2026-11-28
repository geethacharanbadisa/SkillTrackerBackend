#!/usr/bin/env node
// End-to-end checks for the security features. Never touches MONGO_URL.
//
//   npm run verify:security
//   MONGO_URL_TEST=mongodb://127.0.0.1:27017/skilltracker-verify npm run verify:security
//
// Without MONGO_URL_TEST an in-memory MongoDB (mongodb-memory-server) is used.
// Prints PASS/FAIL per check and exits non-zero if anything fails.

const TEST_PORT = Number(process.env.VERIFY_PORT) || 5099;
const PASSWORD = "Passw0rd!";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let failures = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"} | ${name}${detail ? ` | ${detail}` : ""}`);
  if (!ok) failures += 1;
}

// ---------------------------------------------------------------- test database
const testUri = String(process.env.MONGO_URL_TEST || "").trim();

if (testUri && testUri === String(process.env.MONGO_URL || "").trim()) {
  console.error("Refusing to run: MONGO_URL_TEST is the same as MONGO_URL (the real database).");
  process.exit(1);
}

process.env.JWT_SECRET = process.env.JWT_SECRET || "verify-security-secret";
process.env.ADMIN_EMAILS = "Admin@Test.com, boss@test.com";
process.env.ARDUINO_ENABLED = "false";
process.env.ALERT_CLEAR_MS = "3000";
process.env.PORT = String(TEST_PORT);
process.env.RATE_LIMIT_MAX = "20";
process.env.RATE_LIMIT_WINDOW_MS = "10000";
process.env.SESSION_ACTIVE_WINDOW_MS = "120000";
process.env.SESSION_TAKEOVER_THRESHOLD = "3";
process.env.SESSION_TAKEOVER_WINDOW_MS = "300000";

let memoryServer = null;

if (testUri) {
  console.log(`--- using MONGO_URL_TEST (${testUri}) ---`);
  process.env.MONGO_URL = testUri;
} else {
  console.log("--- starting in-memory MongoDB (mongodb-memory-server) ---");
  const { MongoMemoryServer } = await import("mongodb-memory-server");
  memoryServer = await MongoMemoryServer.create();
  process.env.MONGO_URL = memoryServer.getUri();
}

const BASE = `http://127.0.0.1:${TEST_PORT}/api`;

async function req(method, path, { token, body } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { status: res.status, data };
}

async function waitReady() {
  for (let i = 0; i < 80; i += 1) {
    try {
      const r = await req("POST", "/auth/signup", {
        body: { email: "admin@test.com", password: PASSWORD },
      });
      if (r.status === 200 || r.status === 400) return true;
    } catch {
      // server not listening yet
    }
    await sleep(500);
  }
  return false;
}

async function finish(code) {
  if (memoryServer) await memoryServer.stop();
  process.exit(code);
}

// -------------------------------------------------------------------- run
await import("../server.js");
const { getStatus } = await import("../services/securityState.js");

console.log("--- readiness ---");
const ready = await waitReady();
check("server + database ready", ready);
if (!ready) await finish(1);

// ------------------------------------------------------- signup / admin roles
console.log("--- signup / admin ---");
const signup = await req("POST", "/auth/signup", {
  body: { email: "sanitise@test.com", password: PASSWORD },
});
check(
  "signup returns only {id,email}",
  signup.data?.user && Object.keys(signup.data.user).sort().join(",") === "email,id",
  JSON.stringify(signup.data?.user)
);
check("signup response has no password hash", !JSON.stringify(signup.data).includes("$2"));

const adminLogin = await req("POST", "/auth/login", {
  body: { email: "admin@test.com", password: PASSWORD },
});
check("admin login reports isAdmin=true", adminLogin.data?.isAdmin === true);
const adminToken = adminLogin.data?.token;

const userLogin = await req("POST", "/auth/login", {
  body: { email: "sanitise@test.com", password: PASSWORD },
});
check("normal login reports isAdmin=false", userLogin.data?.isAdmin === false);
const userToken = userLogin.data?.token;

const me = await req("GET", "/auth/me", { token: userToken });
check(
  "/auth/me returns {email,isAdmin}",
  me.status === 200 && me.data?.email === "sanitise@test.com" && me.data?.isAdmin === false,
  JSON.stringify(me.data)
);

const forbidden = await req("GET", "/security/status", { token: userToken });
check("non-admin gets 403 on /security/status", forbidden.status === 403);

const adminStatus = await req("GET", "/security/status", { token: adminToken });
check(
  "admin /security/status is NORMAL",
  adminStatus.status === 200 && adminStatus.data?.state === "NORMAL",
  JSON.stringify(adminStatus.data)
);
check("status reports no Arduino without hardware", adminStatus.data?.arduinoConnected === false);

// ------------------------------------------------------------- rate limiting
console.log("--- rate limiting ---");
await sleep(10600); // start from a clean window

const codes = [];
let duringFlood = null;
for (let i = 0; i < 25; i += 1) {
  const r = await req("GET", "/auth/me");
  codes.push(r.status);
  if (i === 20) {
    // Still inside the exhausted window: the admin panel must keep working.
    duringFlood = await req("GET", "/security/status", { token: adminToken });
  }
}

const allowed = codes.filter((c) => c !== 429).length;
const blocked = codes.filter((c) => c === 429).length;
check("25 fast requests -> 20 allowed + 5 x 429", allowed === 20 && blocked === 5, `allowed=${allowed} blocked=${blocked}`);

check(
  "/api/security/status stays 200 during the flood",
  duringFlood?.status === 200,
  `status=${duringFlood?.status}`
);
check(
  "status shows the rate-limit attack during the flood",
  duringFlood?.data?.state === "ATTACK" && duringFlood?.data?.reason === "RATE_LIMIT",
  JSON.stringify(duringFlood?.data)
);

const lastBlocked = codes.at(-1);
check("the flood ends with 429s", lastBlocked === 429, `last=${lastBlocked}`);

const rateLimited = await req("GET", "/auth/me");
check(
  "429 body is RATE_LIMITED json",
  rateLimited.status === 429 &&
    rateLimited.data?.code === "RATE_LIMITED" &&
    rateLimited.data?.message === "Too many requests. Please slow down.",
  JSON.stringify(rateLimited.data)
);

const attackNow = getStatus();
check(
  "alarm is ATTACK right after the flood",
  attackNow.state === "ATTACK" && attackNow.reason === "RATE_LIMIT",
  JSON.stringify(attackNow)
);

const clearStart = Date.now();
let clearedIn = null;
for (let i = 0; i < 60; i += 1) {
  if (getStatus().state === "NORMAL") {
    clearedIn = Date.now() - clearStart;
    break;
  }
  await sleep(100);
}
check(
  "returns to NORMAL after ALERT_CLEAR_MS",
  clearedIn !== null && clearedIn > 2500 && clearedIn < 4500,
  `${clearedIn}ms`
);

// /api/security is exempt, so the events list is readable without waiting.
const rateEvents = await req("GET", "/security/events?limit=50", { token: adminToken });
const rateLimitRows = (Array.isArray(rateEvents.data) ? rateEvents.data : []).filter(
  (e) => e.type === "RATE_LIMIT"
);
check("only ONE RATE_LIMIT event for the flood", rateLimitRows.length === 1, `rows=${rateLimitRows.length}`);
check("event IP has no ::ffff: prefix", rateLimitRows[0]?.ip === "127.0.0.1", String(rateLimitRows[0]?.ip));
check(
  "events are newest first",
  rateEvents.data?.length > 0 &&
    new Date(rateEvents.data[0].createdAt) >= new Date(rateEvents.data.at(-1).createdAt)
);

// --------------------------------------------------------- session takeover
console.log("--- single session / takeover ---");
await sleep(10600); // window reset before using limited routes again

const victim = "takeover@test.com";
await req("POST", "/auth/signup", { body: { email: victim, password: PASSWORD } });

const login = async () =>
  (await req("POST", "/auth/login", { body: { email: victim, password: PASSWORD } })).data?.token;

const tokens = [];
tokens.push(await login());
await sleep(400);
check("first login raises no alarm", getStatus().state === "NORMAL");
check("first token works", (await req("GET", "/auth/me", { token: tokens[0] })).status === 200);

tokens.push(await login());
await sleep(600);
const replaced1 = await req("GET", "/auth/me", { token: tokens[0] });
check(
  "old token -> 401 SESSION_REPLACED",
  replaced1.status === 401 && replaced1.data?.code === "SESSION_REPLACED",
  JSON.stringify(replaced1.data)
);
check("1 takeover does not alarm", getStatus().state === "NORMAL");

tokens.push(await login());
await sleep(600);
const replaced2 = await req("GET", "/auth/me", { token: tokens[1] });
check(
  "2nd old token -> 401 SESSION_REPLACED",
  replaced2.status === 401 && replaced2.data?.code === "SESSION_REPLACED"
);
check("2 takeovers do not alarm", getStatus().state === "NORMAL");

tokens.push(await login());
await sleep(800);
const replaced3 = await req("GET", "/auth/me", { token: tokens[2] });
check(
  "3rd old token -> 401 SESSION_REPLACED",
  replaced3.status === 401 && replaced3.data?.code === "SESSION_REPLACED"
);
check(
  "3 takeovers raise REPEATED_SESSION_TAKEOVER",
  getStatus().state === "ATTACK" && getStatus().reason === "REPEATED_SESSION_TAKEOVER",
  JSON.stringify(getStatus())
);
check("newest token still works", (await req("GET", "/auth/me", { token: tokens[3] })).status === 200);

const takeoverEvents = await req("GET", "/security/events?limit=50", { token: adminToken });
const replacedRows = (Array.isArray(takeoverEvents.data) ? takeoverEvents.data : []).filter(
  (e) => e.type === "SESSION_REPLACED" && e.email === victim
);
check("3 SESSION_REPLACED events logged", replacedRows.length === 3, `rows=${replacedRows.length}`);
check("SESSION_REPLACED is severity info", replacedRows.every((e) => e.severity === "info"));
check(
  "takeover alarm is logged",
  (takeoverEvents.data || []).some(
    (e) => e.type === "REPEATED_SESSION_TAKEOVER" && e.email === victim
  )
);

// ------------------------------------------------------- logout is not an attack
console.log("--- logout then login elsewhere ---");
await sleep(10600);

const quiet = "logout@test.com";
await req("POST", "/auth/signup", { body: { email: quiet, password: PASSWORD } });
const loginAs = async (email) =>
  (await req("POST", "/auth/login", { body: { email, password: PASSWORD } })).data?.token;

const firstToken = await loginAs(quiet);
const loggedOut = await req("POST", "/auth/logout", { token: firstToken });
check("logout returns 200", loggedOut.status === 200, JSON.stringify(loggedOut.data));

const ended = await req("GET", "/auth/me", { token: firstToken });
check(
  "logged-out token -> 401 SESSION_ENDED",
  ended.status === 401 && ended.data?.code === "SESSION_ENDED",
  JSON.stringify(ended.data)
);

const secondToken = await loginAs(quiet);
await sleep(800);
check("login after logout works", (await req("GET", "/auth/me", { token: secondToken })).status === 200);

const quietEvents = await req("GET", "/security/events?limit=50", { token: adminToken });
const quietReplaced = (Array.isArray(quietEvents.data) ? quietEvents.data : []).filter(
  (e) => e.type === "SESSION_REPLACED" && e.email === quiet
);
check("no takeover event after a clean logout", quietReplaced.length === 0, `rows=${quietReplaced.length}`);

// -------------------------------------------------------------- auth errors
console.log("--- auth error codes ---");
const noToken = await req("GET", "/auth/me");
check("no token -> 401", noToken.status === 401, JSON.stringify(noToken.data));

const badToken = await req("GET", "/auth/me", { token: "not-a-jwt" });
check("bad token -> 403", badToken.status === 403);

const jwt = (await import("jsonwebtoken")).default;
const legacyToken = jwt.sign(
  { id: "000000000000000000000000", email: "gone@test.com" },
  process.env.JWT_SECRET,
  { expiresIn: "1h" }
);
const legacy = await req("GET", "/auth/me", { token: legacyToken });
check(
  "token without sid -> 401 SESSION_INVALID",
  legacy.status === 401 && legacy.data?.code === "SESSION_INVALID",
  JSON.stringify(legacy.data)
);

console.log(`--- ${failures === 0 ? "ALL CHECKS PASSED" : `${failures} CHECK(S) FAILED`} ---`);
await finish(failures === 0 ? 0 : 1);
