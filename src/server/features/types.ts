import type { Query } from "@anthropic-ai/claude-agent-sdk";
import type { ServerMessage } from "../../shared/protocol.js";

/**
 * Capabilities a stateful feature needs from the server runtime, without
 * depending on ws-handler internals. Constructed per session when a feature
 * starts.
 */
export interface FeatureContext {
  sessionId: string;
  conversationId: string;
  /** Broadcast a server message to all clients in this session. */
  broadcast: (message: ServerMessage) => void;
}

/**
 * A server-side feature that handles its own client→server events.
 *
 * Registered in features/registry.ts; ws-handler routes feature-namespaced
 * messages to `onClientEvent`. (P2 in the architecture plan formalizes the
 * envelope routing; until then ws-handler may call features directly.)
 */
export interface ServerFeature {
  /** Unique feature name, e.g. "workflow". */
  readonly name: string;
  /** Handle a client→server event addressed to this feature. */
  onClientEvent(ctx: FeatureContext, event: unknown): Promise<void>;
}

/** A handle to an in-flight SDK query, used for control (interrupt, etc.). */
export type QueryHandle = Pick<
  Query,
  "interrupt" | "setPermissionMode" | "getContextUsage" | "stopTask"
>;
