// In-memory stand-in for the "serialport" package.
// scripts/mock-loader.mjs redirects `import ... from "serialport"` here, so
// services/arduino.js can be exercised without hardware or extra dependencies.

export const mockState = {
  // Ports reported by SerialPort.list(): { path, vendorId, manufacturer }
  list: [],
  // Every mock port created during the run, oldest first.
  created: [],
  // When set, open() fails with this message (busy / missing board).
  openError: null,
};

export class SerialPort {
  constructor({ path, baudRate, autoOpen = false } = {}) {
    this.path = path;
    this.baudRate = baudRate;
    this.isOpen = false;
    this.writes = [];
    this.writeTimes = [];
    this.openedAt = null;
    this._listeners = new Map();

    mockState.created.push(this);
    if (autoOpen) this.open();
  }

  static async list() {
    return mockState.list.map((entry) => ({ ...entry }));
  }

  open(callback = () => {}) {
    setTimeout(() => {
      if (mockState.openError) {
        this.isOpen = false;
        callback(new Error(mockState.openError));
        return;
      }
      this.isOpen = true;
      this.openedAt = Date.now();
      callback();
    }, 0);
  }

  write(data, callback = () => {}) {
    if (!this.isOpen) {
      const err = new Error("Port is not open");
      callback(err);
      return false;
    }
    this.writes.push(String(data));
    this.writeTimes.push(Date.now());
    callback();
    return true;
  }

  close(callback = () => {}) {
    this.isOpen = false;
    callback();
  }

  on(event, handler) {
    const handlers = this._listeners.get(event) || [];
    handlers.push(handler);
    this._listeners.set(event, handlers);
    return this;
  }

  removeAllListeners() {
    this._listeners.clear();
    return this;
  }

  // Test helpers.
  emit(event, payload) {
    if (event === "close") this.isOpen = false;
    for (const handler of this._listeners.get(event) || []) handler(payload);
  }

  simulateUnplug() {
    this.emit("close");
  }
}

export default { SerialPort, mockState };
