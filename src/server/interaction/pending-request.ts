/**
 * Generic pending-request service.
 *
 * Manages in-flight "ask the client something and wait for a response"
 * interactions: hold a Promise, notify the client, wait for a response by
 * requestId, time out if no response arrives.
 *
 * Reused by:
 * - AskUserQuestion (PendingRequests<Question[], Answers>) — see ask-user-manager.ts
 * - Workflow plan approval (PendingRequests<WorkflowPlan, PlanDecision>)
 * - Any future "pause and ask the user before continuing" interaction
 */

/** A request enriched with its generated id, passed to the notify callback. */
export type RequestWithId<TReq> = TReq & { requestId: string };

interface PendingEntry<TRes> {
  resolve: (response: TRes) => void;
  reject: (error: Error) => void;
  timeout: NodeJS.Timeout;
}

export class PendingRequests<TReq, TRes> {
  private pending = new Map<string, PendingEntry<TRes>>();

  constructor(
    /** Prefix for generated request ids (e.g. "question", "workflow-plan"). */
    private readonly idPrefix: string = "req",
    /** Default timeout in ms before a pending request is rejected. */
    private readonly defaultTimeoutMs: number = 300_000,
  ) {}

  /**
   * Create a new request, notify the client via `send`, and wait for a
   * response. Resolves with the response, or rejects on timeout.
   */
  request(
    req: TReq,
    send: (request: RequestWithId<TReq>) => void,
    timeoutMs: number = this.defaultTimeoutMs,
  ): Promise<TRes> {
    const requestId = `${this.idPrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;

    return new Promise<TRes>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error(`Request timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      this.pending.set(requestId, { resolve, reject, timeout });

      // Notify the client about the pending request.
      send({ ...req, requestId } as RequestWithId<TReq>);
    });
  }

  /**
   * Resolve a pending request with the client's response.
   * Returns true if the request was found and resolved.
   */
  respond(requestId: string, response: TRes): boolean {
    const entry = this.pending.get(requestId);
    if (!entry) {
      console.warn(`[pending-request] No pending request for id: ${requestId}`);
      return false;
    }
    clearTimeout(entry.timeout);
    this.pending.delete(requestId);
    entry.resolve(response);
    return true;
  }

  /** Reject and clear all pending requests (e.g. on session end / cancel). */
  cancelAll(reason: string = "Cancelled"): void {
    for (const [requestId, entry] of this.pending) {
      clearTimeout(entry.timeout);
      entry.reject(new Error(reason));
      console.log(`[pending-request] Cancelled pending request: ${requestId} (${reason})`);
    }
    this.pending.clear();
  }

  /** Whether there are any pending requests. */
  hasPending(): boolean {
    return this.pending.size > 0;
  }

  /** Number of pending requests. */
  count(): number {
    return this.pending.size;
  }
}
