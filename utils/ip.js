// Express reports IPv4 clients as "::ffff:192.168.1.5"; store the plain address.
export function cleanIp(ip) {
  return String(ip || "").replace(/^::ffff:/i, "");
}

export default cleanIp;
