import { parseM3U } from "./playlist-parser.js";

self.onmessage = ({ data }) => {
  if (data?.type !== "parse") return;
  try {
    const channels = parseM3U(data.text, data.baseUrl || "");
    self.postMessage({ type: "parsed", channels });
  } catch (error) {
    self.postMessage({ type: "error", message: error?.message || "Parser worker failed." });
  }
};