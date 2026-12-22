// Stable lookup keys keep playlist and stream addresses out of localStorage.
function fingerprint(value) {
  let a = 2166136261, b = 5381;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    a = Math.imul(a ^ code, 16777619);
    b = Math.imul(b, 33) ^ code;
  }
  return (a >>> 0).toString(36) + "-" + (b >>> 0).toString(36);
}

export function favoriteStore(source, channels) {
  const key = "streamdeck:favorites:v1:" + fingerprint(source);
  const occurrences = new Map(), keys = new Map();
  for (const channel of channels) {
    const base = fingerprint(JSON.stringify([channel.tvgId || channel.name, channel.url]));
    const index = occurrences.get(base) || 0;
    occurrences.set(base, index + 1);
    keys.set(channel.id, base + "-" + index);
  }
  let saved = new Set();
  function read() {
    try {
      const value = JSON.parse(localStorage.getItem(key) || "[]");
      saved = new Set(Array.isArray(value) ? value.filter(item => typeof item === "string") : []);
    } catch { /* Continue with in-memory stars when storage is unavailable. */ }
  }
  function write(id, enabled) {
    const item = keys.get(id);
    if (!item) return false;
    if (enabled) saved.add(item);
    else saved.delete(item);
    try {
      localStorage.setItem(key, JSON.stringify([...saved]));
      return true;
    } catch { return false; }
  }
  function ids() {
    return channels.filter(c => saved.has(keys.get(c.id))).map(c => c.id);
  }
  read();
  return { key, read, write, ids };
}
