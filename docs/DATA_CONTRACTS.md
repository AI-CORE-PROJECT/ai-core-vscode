# Data contracts

The Webview and extension host exchange messages with a `type` discriminator through VS Code's Webview messaging API. Read the handlers in [src/extension.js](../src/extension.js) and [media/chat.js](../media/chat.js) before extending a message.

| Direction | Events | Payload or ownership |
| --- | --- | --- |
| Webview to host | `turn.started`, `turn.waiting`, `turn.completed`, `turn.acknowledged` | Each event carries `turn_id` and `thread_id`. Start includes `queued_remaining`. Waiting reports `needs_input` or `needs_approval` for the same turn. Completion records `status` (ok or warn), `duration_ms`, `files_changed` and nullable `tests_summary`. An `unfinished` flag suppresses alerts for incomplete work. Acknowledgement uses focus, click or scroll. The Webview also emits local `turn.progress` with step_label and tool_summary. |
| Webview to host | `select`, `refresh`, `login`, `logout`, `account` | Active provider selection and account actions. The host resolves the executable and validates the selected provider. |
| Both directions | `tool-catalog` | The Webview requests local metadata without sending the draft. The host replies with a `tools` array of command, name, description, kind and personal flag. |
| Both directions | `account-quota` | A request ID correlates the dialog request with the active provider name, status and available quota windows. Reset times use Unix seconds. Copilot also reports counts and unlimited entitlements when available. |
| Host to Webview | `quota-indicator` | Latest quota windows for the active account. The toolbar uses them to show or clear the quota warning. |
| Webview to host | `claude-native-usage` | Opens Claude Code in a terminal to consult `/usage` for the connected account. |
| Webview and host | `dictate`, `stop-dictation`, `dictation` | `prepare-whisper` prepares the chosen quality without recording or saving preferences. `whisper-setup-ended` re-enables setup. `save-dictation` stores validated engine, language and quality preferences. A `cancelled` status during setup clears listening without sending. `save-microphone-key` stores F1 through F12 or an empty string to disable the shortcut. `microphones` lists SAPI inputs and `save-microphone` stores the chosen ID in global state. A request ID ties partial, rejected and confirmed phrases and completion to the active draft. Stopping flushes the last phrase. A request without an ID cancels capture. |
| Webview to host | `send`, `stop`, `models` | Conversation identifier, text, image data URLs, optional attached text, prior transcript, instructions, model, effort and permission mode. |
| Host to Webview | `models`, `sent`, `delta`, `reply`, `activity`, `usage`, `done` | Shared provider events. The optional `resolvedModel` on `sent` identifies the requested model. Claude can refine it on `session-id`. Item identifiers correlate response and tool updates within a turn. Activity can include tool kind, a short description, execution metrics and reported file changes. Usage fields depend on the adapter. |
| Both directions | `image-preview` | Request ID and local image path, with an optional bounded data URL in the reply. The host resolves the real path inside a local workspace folder. |
| Host to Webview | `interaction`, `interaction-end` | Temporary permission or question cards keyed by a request ID. Completion, withdrawal or cancellation invalidates the ID. |
| Host to webview | `interaction-reply` | Validated public answer text. The webview records it as a user message with `interaction: true` inside the current turn. |
| Webview to host | `interaction-answer` | Explicit allow/deny or one answer list per question. Original permission data stays with the host. |
| Host to Webview | `done.limit` | Optional quota, rate or context category and optional reset time in Unix seconds. |
| Host to Webview | `turn-waiting` | Indicates a pending VS Code approval or question for the active turn. The terminal `done` event carries the elapsed milliseconds when the provider started the turn. It can flag unconfirmed cancellation. |
| Both directions | `provider-history`, `provider-thread` | Codex thread summaries for the current workspace and the latest messages read on demand. A subsequent send can reference a listed thread ID to resume that session. |
| Both directions | `history-load`, `history-action` | Persisted entries or a confirmed rename or deletion. |
| Webview to host | `history-save`, `selection`, `export` | Local history snapshot, request for editor text or user-selected file export. |
| Both directions | `global-history-search`, `global-history-open` | Open the native workspace search picker and reveal the selected local conversation in the destination Webview. |
| Webview to host | `open-file-link` | The clicked local path, optionally with a line and column. The host opens the file in a trusted VS Code window. |

## Storage

| Location | Data |
| --- | --- |
| VS Code global state | `activeProvider` and `approvalDefaults` for Codex and Claude Code |
| VS Code application setting | `aiCore.interfaceLanguage` accepts `auto` (default), `es`, `en` or `zh-CN`. Automatic mode maps VS Code display locales to Spanish, Simplified Chinese or English, with English as the fallback. The Webview requests changes with `save-language` and receives confirmed updates through `interface-language`. |
| VS Code workspace state | `chatHistorySnapshot` stores the persistence setting and entries together. Older installations can load `chatHistoryEnabled` and `chatHistory`. |
| VS Code workspace state | `chatRecovery` stores drafts, queue order, attachments and interrupted submission data while local history is enabled. Saves are coalesced over 200 ms. The 16 million character limit excludes validated image data. If a save exceeds the limit, the previous recovery state stays on disk. Restored queues retain their manual pause state. |
| Extension global storage | `chat-search` holds one local search index per workspace with titles, dates, provider, archive flag, optional original provider after a switch, searchable message text and an optional message preview of up to 1,000 characters for the global chat cards. Attachments, drafts and tool records are excluded. Results are ordered by recent activity and capped at 100. `chat-open` carries a one-use conversation ID to the destination workspace with a two-minute expiry. |
| Extension host and workspace state | With local history enabled, `chatHistorySnapshot.checkpoints` holds referenced before/after pairs for up to seven days. The Webview receives IDs, expiry and eligibility. The 16 million character history limit applies to entries separately. |
| VS Code global state | `worktreeDraft.` plus the destination folder holds the provider and editable summary for transfer between windows, including when history is disabled. The destination consumes it once. Unclaimed drafts expire after ten minutes and are cleaned on activation. |
| Webview memory | Conversations, drafts, queued follow-ups, attached contents, transient tool details and per-conversation permission selections |
| Provider CLI | Authentication, native sessions and provider-controlled retention |

Each history entry is keyed by a stable conversation ID. Entries carry a provider, title, archive and pin flags, optional instructions, ordered records, `createdAt` and `updatedAt` timestamps in Unix milliseconds, and a `lastMessageId` pointer. Records distinguish user messages, assistant messages and tool or turn metadata. New user messages include `sentAt` in Unix milliseconds. Older entries can lack dates. The transcript projection includes resumable session identifiers when available, measured context and optional edited summaries. The saved snapshot stores sent photos once per distinct image and references them by index from message records. Older records without photo references still load. The host applies the 16 million character limit to the serialized entries and stores the photo payloads alongside them. The projection omits attached file contents and retains up to 4,096 UTF-16 code units of detail per tool step, marking longer output as truncated. Codex thread references identify listed sessions in the Webview. Raw protocol payloads stay inside their adapters. Conversation export supports Markdown and JSON and excludes binary attachments.

## Trust boundaries

The Webview content security policy restricts resources to the extension's permitted sources and permits data URLs for local image previews. Provider output is rendered as text or explicitly constructed elements. Sign-in remains in the provider CLI, and chat messages and selected context are processed under the provider's own configuration and retention terms.
