import { tool, createSdkMcpServer } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod/v4";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { McpServerConfig } from "@anthropic-ai/claude-agent-sdk";
import type { Config } from "../../config.js";
import type { ServerMessage } from "../../shared/protocol.js";
import { takeScreenshot } from "./screenshot.js";
import { mouseClick, mouseDrag, typeText, pressKey, scroll } from "./input.js";
import { guardAction, isHardBlocked } from "./guard.js";

type OnServerMessage = (msg: ServerMessage) => void;

function makeToolResult(text: string): CallToolResult {
  return { content: [{ type: "text", text }] };
}

function makeImageResult(data: string, width: number, height: number, sizeBytes: number): CallToolResult {
  return {
    content: [
      { type: "image", data, mimeType: "image/jpeg" },
      {
        type: "text",
        text: `Screenshot taken: ${width}×${height}px (~${Math.round(sizeBytes / 1024)}KB)\n` +
          `Valid coordinate ranges for subsequent tools: x ∈ [0, ${width}], y ∈ [0, ${height}]\n` +
          `DO NOT use screen resolution values — only use coordinates visible in this image.`,
      },
    ],
  };
}

export function createComputerUseServer(
  config: Required<NonNullable<Config["computerUse"]>>,
  sessionId: string,
  onServerMessage: OnServerMessage,
): McpServerConfig {
  const { maxWidth, screenshotQuality, requireConfirmation, blocklist } = config;

  // Tracks the scale from the last cu_screenshot so coordinate tools can map
  // agent image-coordinates → OS logical screen coordinates correctly.
  // Defaults to 1:1 until the first screenshot is taken.
  let scaleX = 1;
  let scaleY = 1;

  /** Convert agent image-coordinates to OS logical screen coordinates. */
  function toScreen(x: number, y: number): { sx: number; sy: number } {
    return { sx: Math.round(x * scaleX), sy: Math.round(y * scaleY) };
  }

  async function guard(toolName: string, params: Record<string, unknown>) {
    return guardAction(toolName, params, requireConfirmation, blocklist, onServerMessage, sessionId);
  }

  // ── Screenshot ───────────────────────────────────────────────────────────────

  const cuScreenshot = tool(
    "cu_screenshot",
    "Capture a screenshot of the current screen. Always call this before deciding where to click. Coordinates in the returned image map directly to the x/y parameters of cu_click, cu_drag, and cu_scroll.",
    {},
    async (): Promise<CallToolResult> => {
      const shot = await takeScreenshot(maxWidth, screenshotQuality);
      scaleX = shot.scaleX;
      scaleY = shot.scaleY;
      onServerMessage({
        type: "cu_screenshot",
        sessionId,
        data: shot.data,
        width: shot.width,
        height: shot.height,
        timestamp: Date.now(),
      });
      return makeImageResult(shot.data, shot.width, shot.height, shot.sizeBytes);
    },
  );

  // ── Mouse ────────────────────────────────────────────────────────────────────

  const cuClick = tool(
    "cu_click",
    "Click at image coordinates from the last cu_screenshot. Take a screenshot first to confirm the target position.",
    {
      x: z.number().int().describe("X coordinate as seen in the screenshot image"),
      y: z.number().int().describe("Y coordinate as seen in the screenshot image"),
      button: z.enum(["left", "right", "middle"]).default("left").describe("Mouse button"),
      double: z.boolean().default(false).describe("Double-click"),
    },
    async (args): Promise<CallToolResult> => {
      const params = args as Record<string, unknown>;
      const { allowed, reason } = await guard("cu_click", params);
      if (!allowed) return makeToolResult(`Action blocked: ${reason}`);
      const { sx, sy } = toScreen(args.x, args.y);
      onServerMessage({ type: "cu_action", sessionId, tool: "cu_click", params: { ...params, sx, sy } });
      mouseClick(sx, sy, args.button, args.double ? 2 : 1);
      return makeToolResult(`Clicked at image (${args.x}, ${args.y}) → screen (${sx}, ${sy}) with ${args.button}${args.double ? " double" : ""}`);
    },
  );

  const cuDrag = tool(
    "cu_drag",
    "Drag from one image coordinate to another (from the last cu_screenshot).",
    {
      startX: z.number().int(),
      startY: z.number().int(),
      endX: z.number().int(),
      endY: z.number().int(),
    },
    async (args): Promise<CallToolResult> => {
      const params = args as Record<string, unknown>;
      const { allowed, reason } = await guard("cu_drag", params);
      if (!allowed) return makeToolResult(`Action blocked: ${reason}`);
      const { sx: sx1, sy: sy1 } = toScreen(args.startX, args.startY);
      const { sx: sx2, sy: sy2 } = toScreen(args.endX, args.endY);
      onServerMessage({ type: "cu_action", sessionId, tool: "cu_drag", params });
      mouseDrag(sx1, sy1, sx2, sy2);
      return makeToolResult(`Dragged (${args.startX},${args.startY})→(${args.endX},${args.endY}) [screen: (${sx1},${sy1})→(${sx2},${sy2})]`);
    },
  );

  // ── Keyboard ─────────────────────────────────────────────────────────────────

  const cuType = tool(
    "cu_type",
    "Type text into the currently focused element.",
    {
      text: z.string().describe("Text to type"),
    },
    async (args): Promise<CallToolResult> => {
      const params = args as Record<string, unknown>;
      const { allowed, reason } = await guard("cu_type", params);
      if (!allowed) return makeToolResult(`Action blocked: ${reason}`);
      onServerMessage({ type: "cu_action", sessionId, tool: "cu_type", params });
      typeText(args.text);
      return makeToolResult(`Typed: ${args.text.slice(0, 80)}${args.text.length > 80 ? "…" : ""}`);
    },
  );

  const cuKey = tool(
    "cu_key",
    "Press a key or key combination. Common keys: return, tab, escape, space, backspace, up, down, left, right, f1–f12.",
    {
      key: z.string().describe("Key name or character (e.g. 'return', 'c', 'f5')"),
      modifiers: z
        .array(z.enum(["command", "shift", "control", "option"]))
        .default([])
        .describe("Modifier keys to hold"),
    },
    async (args): Promise<CallToolResult> => {
      const params = args as Record<string, unknown>;
      if (isHardBlocked(args.key, args.modifiers)) {
        return makeToolResult(`Action blocked: key combo ${[...args.modifiers, args.key].join("+")} is hard-blocked`);
      }
      const { allowed, reason } = await guard("cu_key", params);
      if (!allowed) return makeToolResult(`Action blocked: ${reason}`);
      onServerMessage({ type: "cu_action", sessionId, tool: "cu_key", params });
      pressKey(args.key, args.modifiers);
      const combo = [...args.modifiers, args.key].join("+");
      return makeToolResult(`Pressed: ${combo}`);
    },
  );

  // ── Scroll ───────────────────────────────────────────────────────────────────

  const cuScroll = tool(
    "cu_scroll",
    "Scroll at image coordinates (from the last cu_screenshot).",
    {
      x: z.number().int(),
      y: z.number().int(),
      direction: z.enum(["up", "down", "left", "right"]),
      amount: z.number().int().min(1).max(20).default(3).describe("Scroll steps"),
    },
    async (args): Promise<CallToolResult> => {
      const params = args as Record<string, unknown>;
      const { allowed, reason } = await guard("cu_scroll", params);
      if (!allowed) return makeToolResult(`Action blocked: ${reason}`);
      const { sx, sy } = toScreen(args.x, args.y);
      onServerMessage({ type: "cu_action", sessionId, tool: "cu_scroll", params });
      scroll(sx, sy, args.direction, args.amount);
      return makeToolResult(`Scrolled ${args.direction} ×${args.amount} at image (${args.x},${args.y}) → screen (${sx},${sy})`);
    },
  );

  // ── Wait ─────────────────────────────────────────────────────────────────────

  const cuWaitFor = tool(
    "cu_wait_for",
    "Wait for a fixed number of seconds before taking the next action. Use after clicking a link or button that triggers a page load or animation.",
    {
      seconds: z.number().min(0.5).max(10).default(2).describe("Seconds to wait"),
    },
    async (args): Promise<CallToolResult> => {
      await new Promise((r) => setTimeout(r, Math.round(args.seconds * 1000)));
      return makeToolResult(`Waited ${args.seconds}s`);
    },
  );

  return createSdkMcpServer({
    name: "computer-use",
    tools: [cuScreenshot, cuClick, cuDrag, cuType, cuKey, cuScroll, cuWaitFor],
    alwaysLoad: true,
  });
}
