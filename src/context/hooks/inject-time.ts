import type { ContextHook } from "../types.js";

/**
 * Format the current time for injection into the system prompt.
 * Uses the server's local timezone and an ISO-like, unambiguous layout
 * (sv-SE locale yields "2026-06-14 15:30:45") plus weekday and zone name.
 */
export function currentTimeString(now: Date = new Date()): string {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const dateTime = now.toLocaleString("sv-SE", { timeZone });
  const weekday = now.toLocaleDateString("en-US", { weekday: "long", timeZone });
  return `${dateTime} ${weekday} (${timeZone})`;
}

const injectTime: ContextHook = async (state) => {
  return { ...state, currentTime: currentTimeString() };
};

export default injectTime;
