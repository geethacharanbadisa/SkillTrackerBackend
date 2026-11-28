// Maps `import ... from "serialport"` to the in-memory mock.
export async function resolve(specifier, context, nextResolve) {
  if (specifier === "serialport") {
    return { url: new URL("./mock-serialport.mjs", import.meta.url).href, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
