import type { ServerMessage } from "../../shared/protocol.js";
import type { FeatureContext, QueryHandle } from "../features/types.js";

/** Lifecycle phases shared by stateful, multi-turn commands. */
export type FeaturePhase =
  | "idle"
  | "running"
  | "paused"
  | "done"
  | "failed";

/**
 * Base class for stateful, multi-turn commands (e.g. /workflow).
 *
 * Provides the common skeleton called out in the architecture plan (§3.5):
 * - session-scoped single-instance guard (one active run per session)
 * - lifecycle phase tracking
 * - a held SDK Query handle for control (interrupt / getContextUsage)
 * - state broadcast helper
 * - pause / resume / stop scaffolding (subclasses implement the specifics)
 *
 * Subclasses implement the feature's business logic in `start()` and the
 * control hooks. The base enforces "can only start when idle" and cleans up
 * the query handle on terminal transitions.
 */
export abstract class StatefulSessionFeature<TState> {
  protected phase: FeaturePhase = "idle";
  protected state: TState;
  protected ctx?: FeatureContext;
  /** Held SDK query handle for the currently running turn, if any. */
  protected query?: QueryHandle;

  constructor(initialState: TState) {
    this.state = initialState;
  }

  getPhase(): FeaturePhase {
    return this.phase;
  }

  /** True if a run is active (not idle and not terminal). */
  isActive(): boolean {
    return this.phase === "running" || this.phase === "paused";
  }

  /**
   * Begin a new run. Enforces single-instance: throws if one is already active.
   * Subclasses do their setup then call `super.begin(ctx)` or set phase via the
   * provided helpers.
   */
  protected assertIdle(): void {
    if (this.isActive()) {
      throw new Error(
        `A ${this.constructor.name} run is already active in this session ` +
          `(phase: ${this.phase}). Stop or finish it before starting a new one.`,
      );
    }
  }

  /** Attach the runtime context and mark the run as running. */
  protected begin(ctx: FeatureContext): void {
    this.assertIdle();
    this.ctx = ctx;
    this.phase = "running";
  }

  /** Set/replace the held query handle (call when starting an SDK query). */
  protected setQuery(handle: QueryHandle | undefined): void {
    this.query = handle;
  }

  /** Broadcast a server message to the session (no-op if not started). */
  protected emit(message: ServerMessage): void {
    this.ctx?.broadcast(message);
  }

  /** Transition to a terminal phase and drop the query handle. */
  protected finish(phase: "done" | "failed"): void {
    this.phase = phase;
    this.query = undefined;
  }

  /** Reset to idle (e.g. after stop), clearing the query handle. */
  protected reset(): void {
    this.phase = "idle";
    this.query = undefined;
  }

  // ── Lifecycle hooks (subclasses implement) ──

  /** Start a new run from user input. Must call `begin()` after `assertIdle()`. */
  abstract start(input: string, ctx: FeatureContext): Promise<void>;

  /** Pause the run (default contract: stop in-flight work, set phase=paused). */
  abstract pause(): Promise<void>;

  /** Resume a paused run. */
  abstract resume(): Promise<void>;

  /** Stop the run entirely and return to idle. */
  abstract stop(): Promise<void>;
}
