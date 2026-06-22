import type { CommandContext } from "./types.js";
import { sysMessage } from "./types.js";

/**
 * /cd [path] — change the agent's working directory for the CURRENT session.
 *
 * With no argument, prints the current working directory. With a path, asks the
 * server to switch: the server resolves it relative to the session's current cwd
 * (so "/cd ../foo" works), expands a leading "~", validates it's a directory,
 * and echoes back the authoritative `cwd` message (or an `error`). cwd is
 * per-session, so other sessions are unaffected.
 */
export function handleCd(ctx: CommandContext): void {
  const { args, dispatch, wsClient, state } = ctx;
  const target = args.join(" ").trim();

  if (!target) {
    dispatch(sysMessage(`Current directory: ${state.cwd ?? process.cwd()}`));
    return;
  }

  wsClient.setCwd(state.sessionId, target);
  dispatch(sysMessage(`Changing working directory to: ${target} ...`));
}
