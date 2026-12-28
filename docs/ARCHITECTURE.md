# Architecture

| Responsibility | Module |
| --- | --- |
| Extension registration, Webview markup, settings, trust checks, account terminals and workspace storage | [src/extension.js](../src/extension.js) |
| Local agent and skill metadata, slash suggestions and draft insertion | [src/tool-catalog.js](../src/tool-catalog.js), [media/commands.js](../media/commands.js) |
| Account lookup for Codex and Claude, plus Copilot CLI availability probing | [src/accounts.js](../src/accounts.js) |
| Codex threads, turns, approvals, cancellation and App Server events | [src/codex-chat.js](../src/codex-chat.js) |
| Claude CLI sessions and Copilot ACP sessions, including streaming and provider permission requests | [src/provider-chat.js](../src/provider-chat.js) |
| Composer, conversation state, local-history projection and safe rendering | [media/chat.js](../media/chat.js) |
| Cross-workspace search index and conversation handoff | [src/global-history.js](../src/global-history.js) |
| Draft and queue recovery, context, Markdown and file review | [session](../media/session.js), [queue](../media/queue.js), [context](../media/context.js), [markdown](../media/markdown.js), [review](../media/review.js) |
| Turn captures and native editor operations | [checkpoints](../src/checkpoints.js), [turn review](../src/turn-review.js) |
| Local Git worktree creation for conversation drafts | [worktree](../src/worktree.js) |
| Theme, layout and shared menu styles | [media/chat.css](../media/chat.css) |
| Shared interface translations for host notifications, the initial Webview template and dynamic controls | [media/language.js](../media/language.js) |

## Lifecycle of a turn

1. The Webview collects the draft, attachments and options and posts a `send` message.
2. The extension host validates the request, checks provider readiness and workspace trust, and forwards it to the active adapter.
3. The adapter starts or reuses the provider session. It translates native messages into shared events such as `sent`, `delta`, `activity` and `done`.
4. The Webview updates the transcript. When a turn finishes, it can send a reduced history snapshot to VS Code workspace storage if the user enabled local history.
5. The stop button posts `stop`. The adapter interrupts the Codex turn, stops the Claude process or sends an ACP cancellation notification to Copilot.

The host owns subprocesses and disposes them when the view is disposed. Claude starts a process per turn and resumes using its session identifier. Codex and Copilot reuse their protocol processes while the adapters remain available. Restored conversations use native session references where supported and bounded prior text for new sessions. See the [data contracts](DATA_CONTRACTS.md) for the message fields and storage boundaries.
