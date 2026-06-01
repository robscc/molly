import React, { useState, useEffect } from "react";
import { Box, Text } from "ink";
import { SessionSelector } from "./components/SessionSelector.js";
import { SessionConflictDialog } from "./components/SessionConflictDialog.js";
import { NewSessionInput } from "./components/NewSessionInput.js";
import { App } from "./App.js";
import { authFetch } from "./auth.js";
import type { WebSocketClient } from "./ws-client.js";
import type { SessionInfo } from "../shared/protocol.js";

interface SessionManagerProps {
  wsClient: WebSocketClient;
  clientId: string;
  initialSessionAlias?: string;
  httpUrl: string;
}

type Phase =
  | { type: "loading" }
  | { type: "selecting"; sessions: SessionInfo[] }
  | { type: "conflict"; alias: string; session: SessionInfo }
  | { type: "creating" }
  | { type: "joining"; alias: string }
  | { type: "active"; alias: string }
  | { type: "error"; message: string };

export function SessionManager({
  wsClient,
  clientId,
  initialSessionAlias,
  httpUrl,
}: SessionManagerProps) {
  const [phase, setPhase] = useState<Phase>({ type: "loading" });

  useEffect(() => {
    async function initialize() {
      try {
        // Fetch existing sessions (with auth)
        const response = await authFetch(`${httpUrl}/api/sessions`);
        if (!response.ok) {
          throw new Error(`Failed to fetch sessions: ${response.statusText}`);
        }

        const data = await response.json();
        const sessions: SessionInfo[] = data.sessions || [];

        if (initialSessionAlias) {
          // Check if the specified session exists
          const existingSession = sessions.find(
            (s) => s.conversationId === initialSessionAlias
          );

          if (existingSession) {
            // Session exists, show conflict dialog
            setPhase({
              type: "conflict",
              alias: initialSessionAlias,
              session: existingSession,
            });
          } else {
            // Session doesn't exist, create it
            setPhase({ type: "joining", alias: initialSessionAlias });
          }
        } else {
          // No --session flag, show selector
          setPhase({ type: "selecting", sessions });
        }
      } catch (err) {
        setPhase({
          type: "error",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }

    initialize();
  }, [initialSessionAlias, httpUrl]);

  const handleSelectSession = (alias: string | null) => {
    if (alias === null) {
      // User selected [New session]
      setPhase({ type: "creating" });
    } else {
      // User selected existing session
      setPhase({ type: "joining", alias });
    }
  };

  const handleConflictResolution = async (action: "rejoin" | "new" | "cancel") => {
    if (action === "cancel") {
      process.exit(0);
    } else if (action === "rejoin") {
      if (phase.type === "conflict") {
        setPhase({ type: "joining", alias: phase.alias });
      }
    } else if (action === "new") {
      setPhase({ type: "creating" });
    }
  };

  const handleCreateSession = (alias: string) => {
    setPhase({ type: "joining", alias });
  };

  const handleCancel = () => {
    process.exit(0);
  };

  // Render based on current phase
  switch (phase.type) {
    case "loading":
      return (
        <Box padding={1}>
          <Text>Loading sessions...</Text>
        </Box>
      );

    case "selecting":
      return (
        <SessionSelector
          sessions={phase.sessions}
          onSelect={handleSelectSession}
          onCancel={handleCancel}
        />
      );

    case "conflict":
      return (
        <SessionConflictDialog
          alias={phase.alias}
          session={phase.session}
          onSelect={handleConflictResolution}
        />
      );

    case "creating":
      return <NewSessionInput onSubmit={handleCreateSession} onCancel={handleCancel} />;

    case "joining":
      // Transition to active - App component will handle the join
      setPhase({ type: "active", alias: phase.alias });
      return (
        <Box padding={1}>
          <Text>Joining session: {phase.alias}...</Text>
        </Box>
      );

    case "active":
      return (
        <App
          wsClient={wsClient}
          initialSessionAlias={phase.alias}
          initialClientId={clientId}
        />
      );

    case "error":
      return (
        <Box padding={1}>
          <Text color="red">Error: {phase.message}</Text>
        </Box>
      );
  }
}
