export function parseM3U(text, baseUrl = "") {
  const channels = [];
  if (typeof text !== "string") return channels;
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  let pending = null;
  let pendingGroup = "";
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("#EXTINF")) {
      pending = parseExtinf(line);
      pendingGroup = "";
      continue;
    }
    if (line.startsWith("#EXTGRP:")) {
      pendingGroup = line.slice("#EXTGRP:".length).trim();
      continue;
    }
    if (line.startsWith("#EXTVLCOPT:") && pending) {
      const option = line.slice("#EXTVLCOPT:".length).trim();
      pending.attributes[`extvlcopt:${option.split("=", 1)[0]}`] = option;
      continue;
    }
    if (line.startsWith("#")) continue;
    if (!pending) continue;
    const url = resolveStreamUrl(line, baseUrl);
    const identity = `${pending.tvgId || pending.name}|${url}|${channels.length}`;
    channels.push({
      id: stableId(identity),
      name: pending.name || pending.tvgName || pending.tvgId || "Unnamed channel",
      url,
      logo: pending.logo || "",
      group: pending.group || pendingGroup || "Uncategorized",
      tvgId: pending.tvgId || "",
      tvgName: pending.tvgName || "",
      country: pending.country || pending["tvg-country"] || "",
      language: pending.language || pending["tvg-language"] || "",
      category: pending.category || "",
      attributes: { ...pending.attributes },
    });
    pending = null;
    pendingGroup = "";
  }
  return channels;
}

export function parseExtinf(line) {
  const comma = line.indexOf(",");
  const metadata = comma >= 0 ? line.slice(0, comma) : line;
  const suffixName = comma >= 0 ? line.slice(comma + 1).trim() : "";
  const attributes = {};
  const attrPattern = /([A-Za-z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+))/g;
  let match;
  while ((match = attrPattern.exec(metadata))) {
    attributes[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? "";
  }
  const name = suffixName || attributes["tvg-name"] || attributes.name || attributes["channel-name"] || "";
  return {
    name,
    tvgId: attributes["tvg-id"] || "",
    tvgName: attributes["tvg-name"] || "",
    logo: attributes["tvg-logo"] || attributes.logo || "",
    group: attributes["group-title"] || attributes.group || "",
    country: attributes.country || attributes["tvg-country"] || "",
    language: attributes.language || attributes["tvg-language"] || "",
    category: attributes.category || "",
    attributes
  };
}

function resolveStreamUrl(value, baseUrl) {
  if (!baseUrl) return value;
  try { return new URL(value, baseUrl).href; } catch { return value; }
}

function stableId(value) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `ch-${(hash >>> 0).toString(36)}`;
}