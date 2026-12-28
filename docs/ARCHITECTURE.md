# Architecture

| Responsibility | Module |
| --- | --- |
| Extension registration, Webview markup, settings, trust checks, account terminals and workspace storage | [src/extension.js](../src/extension.js) |
| Account lookup for Codex and Claude, plus Copilot CLI availability probing | [src/accounts.js](../src/accounts.js) |
| Codex threads, turns, approvals, cancellation and App Server events | [src/codex-chat.js](../src/codex-chat.js) |
| Claude CLI sessions and Copilot ACP sessions, including streaming and provider permission requests | [src/provider-chat.js](../src/provider-chat.js) |
| Composer, conversation state, local-history projection and safe rendering | [media/chat.js](../media/chat.js) |
| Theme, layout and shared menu styles | [media/chat.css](../media/chat.css) |

## Lifecycle of a turn

1. The Webview collects the draft, attachments and options and posts a `send` message.
2. The extension host validates the request, checks provider readiness and workspace trust, and forwards it to the active adapter.
3. The adapter starts or reuses the provider session. It translates native messages into shared events such as `sent`, `delta`, `activity` and `done`.
4. The Webview updates the transcript. When a turn finishes, it can send a reduced history snapshot to VS Code workspace storage if the user enabled local history.
5. The stop button posts `stop`. The adapter interrupts the Codex turn, stops the Claude process or sends an ACP cancellation notification to Copilot.

The host owns subprocesses and disposes them when the view is disposed. Claude starts a process per turn and resumes using its session identifier. Codex and Copilot reuse their protocol processes while the adapters remain available. A restored AI-CORE conversation starts a new provider session with bounded prior text. See the [data contracts](DATA_CONTRACTS.md) for the message fields and storage boundaries.
