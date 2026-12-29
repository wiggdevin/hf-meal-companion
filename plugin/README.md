# JADOS — Just A Dash Of Sugar

In Settings → Connections → Other AI apps, create one personal token per client. Start with `read` for discovery and account reads. Add `log:write` for water and coach turns, `constraints:write` for rules, `shopping:read` or `shopping:write` for shopping (which also requires account access), `health:read` for `get_workouts`, `get_sleep` and `get_dynamic_nutrition`, and `health:write` for `log_workout` and `log_sleep`. Other scopes are reserved. Store the one-time value in a secret manager. Revoke a lost token in Settings.

## Claude Code

Provide `MEAL_COMPANION_URL` (the HTTPS app origin without a trailing slash) and `MEAL_COMPANION_TOKEN` to the Claude Code process through your environment. From this repository, run `claude --plugin-dir ./plugin`. Check `/mcp` and ask for today's logged totals. The [Claude plugin](https://code.claude.com/docs/en/plugins-reference) loads the skill and Streamable HTTP configuration together. For a standalone connection use the Claude Code snippet in Settings instead.

## Claude Desktop

Install a reviewed version of [mcp-remote](https://github.com/punkpeye/mcp-remote) locally. Use the Claude Desktop snippet under Connect an app in your Desktop MCP configuration, merging its entry into any existing `mcpServers`. Set the command to the full executable path if necessary. Start Desktop with `MEAL_COMPANION_TOKEN` available to the bridge process. Restart after editing. The local stdio bridge supplies the bearer header to the remote endpoint.

## Antigravity

In the [MCP configuration](https://antigravity.google/docs/build-plugins/), merge the Settings snippet into `mcpServers`. The remote `serverUrl` is your origin followed by `/api/mcp`. Supply the private token through the plugin variable prompt and enable the server. Verify with a read before allowing writes.

## AG-UI & CopilotKit `HttpAgent`

POST JSON with a stable `threadId`, a unique `runId`, and a final user message with `id`, `role` and text `content` to `/api/ag-ui`. Use a bearer token with `read` and `log:write`. Retry the same run with the same IDs. Read [AG-UI events](https://docs.ag-ui.com/concepts/events) until `RUN_FINISHED` or `RUN_ERROR`. The server uses its own history and returns proposed actions as cards. No client action is executed.

Because JADOS `/api/ag-ui` speaks standard AG-UI SSE (`RUN_STARTED`, `TEXT_MESSAGE_*`, `TOOL_CALL_*`, `RUN_FINISHED`, `RUN_ERROR`), it plugs directly into CopilotKit's `HttpAgent` (`@ag-ui/client` / `@copilotkit/runtime`) without extra client adapters:

```ts
import { HttpAgent } from "@ag-ui/client";

const agent = new HttpAgent({
  url: `${process.env.JADAS_URL}/api/ag-ui`,
  headers: { Authorization: `Bearer ${process.env.JADAS_TOKEN}` },
});
```

Native ChatGPT connector support awaits OAuth 2.1.
