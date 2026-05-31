---
name: create-agent
description: Generate a new Agent.md persona file and register it in the routing config
---

When the user asks to create a new agent persona, follow these steps:

1. Ask the user for:
   - Agent name (kebab-case, e.g., "sales-bot")
   - A description of the agent's personality and role
   - Any specific guidelines or constraints

2. Create a markdown file at `data/agents/{name}.md` with the system prompt content based on the user's description. Follow the same structure as `data/agents/default.md`.

3. Read `data/routing.json`, add a new rule entry:
   ```json
   { "match": { "conversationId": "<ask user for target conversation>" }, "agent": "{name}" }
   ```
   Write the updated routing.json back.

4. Confirm to the user that the agent was created and explain how to activate it (the next message in the target conversation will use the new agent).
