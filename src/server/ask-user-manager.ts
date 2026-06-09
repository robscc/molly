import type { UserQuestionRequest, Question } from "../shared/protocol.js";
import { PendingRequests } from "./interaction/pending-request.js";

/**
 * Manages pending AskUserQuestion requests waiting for user responses.
 *
 * Thin wrapper over the generic {@link PendingRequests} service, preserving the
 * AskUserQuestion-specific API (questions in, answers+metadata out).
 */

type QuestionRequest = { questions: Question[]; toolUseId: string };
type QuestionResponse = { answers: Record<string, string>; metadata?: Record<string, unknown> };

const requests = new PendingRequests<QuestionRequest, QuestionResponse>("question");

/**
 * Create a new question request and wait for user response.
 * Returns the answers once the user responds.
 */
export async function askUserQuestion(
  questions: Question[],
  toolUseId: string,
  onAsk: (request: UserQuestionRequest) => void,
  timeoutMs: number = 300_000,
): Promise<QuestionResponse> {
  return requests.request(
    { questions, toolUseId },
    (req) => onAsk(req as UserQuestionRequest),
    timeoutMs,
  );
}

/**
 * Respond to a pending question request.
 * Returns true if the request was found and resolved.
 */
export function respondToQuestion(
  requestId: string,
  answers: Record<string, string>,
  metadata?: Record<string, unknown>,
): boolean {
  return requests.respond(requestId, { answers, metadata });
}

/** Check if there are any pending questions. */
export function hasPendingQuestions(): boolean {
  return requests.hasPending();
}

/** Get the number of pending questions. */
export function getPendingQuestionCount(): number {
  return requests.count();
}

/** Cancel all pending questions (e.g. on session disconnect). */
export function cancelAllPendingQuestions(reason: string = "Session cancelled"): void {
  requests.cancelAll(reason);
}
