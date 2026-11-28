#!/usr/bin/env node
// Demo helper: send a burst of requests and print how many of each status code.
// Usage: node scripts/flood.mjs [baseUrl] [count] [--force]
// Default: http://localhost:5000 with 40 requests to /api/tasks.

const args = process.argv.slice(2).filter((arg) => {
  if (arg === "--force") {
    process.argv.includes("--force");
    return false;
  }
  return true;
});
const force = process.argv.includes("--force");

const baseUrl = (args[0] || "http://localhost:5000").replace(/\/+$/, "");
const count = Number.parseInt(args[1], 10) || 40;
const target = `${baseUrl}/api/tasks`;

function isPrivateHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");

  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;

  if (host === "::1" || host === "0:0:0:0:0:0:0:1") return true;
  if (host.startsWith("fc") || host.startsWith("fd")) return true; // IPv6 unique local
  if (host.startsWith("fe80")) return true; // IPv6 link local

  const parts = host.split(".");
  if (parts.length !== 4) return false;

  const [a, b] = parts.map((part) => Number.parseInt(part, 10));
  if ([a, b].some((n) => Number.isNaN(n))) return false;

  if (a === 127) return true; // loopback
  if (a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 169 && b === 254) return true; // link local

  return false;
}

let url;
try {
  url = new URL(baseUrl);
} catch {
  console.error(`Invalid URL: ${baseUrl}`);
  process.exit(1);
}

if (!/^https?:$/.test(url.protocol)) {
  console.error(`Unsupported protocol: ${url.protocol}`);
  process.exit(1);
}

if (!isPrivateHost(url.hostname)) {
  if (!force) {
    console.error(`Refusing to flood ${url.hostname}: not localhost or a private LAN address.`);
    console.error("Re-run with --force only against a server you own.");
    process.exit(1);
  }
  console.warn(`[flood] --force: flooding ${url.hostname} anyway`);
}

console.log(`[flood] ${count} requests -> ${target}`);

const counts = new Map();
const started = Date.now();

await Promise.all(
  Array.from({ length: count }, async () => {
    try {
      const res = await fetch(target, { method: "GET" });
      counts.set(res.status, (counts.get(res.status) || 0) + 1);
      await res.arrayBuffer().catch(() => {});
    } catch (err) {
      const key = `Failed (${err.code || err.name || "error"})`;
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  })
);

const elapsed = Date.now() - started;
console.log(`[flood] done in ${elapsed}ms`);
for (const [status, total] of [...counts.entries()].sort()) {
  console.log(`  ${status}: ${total}`);
}

const limited = counts.get(429) || 0;
console.log(
  limited > 0
    ? `[flood] ${limited} request(s) were rate limited (HTTP 429).`
    : "[flood] No 429s: raise the count or check RATE_LIMIT_MAX/RATE_LIMIT_WINDOW_MS."
);
