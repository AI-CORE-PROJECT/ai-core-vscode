# Data contracts

The Webview and extension host exchange messages with a `type` discriminator through VS Code's Webview messaging API. Read the handlers in [src/extension.js](../src/extension.js) and [media/chat.js](../media/chat.js) before extending a message.

| Direction | Events | Payload or ownership |
| --- | --- | --- |
| Webview to host | `select`, `refresh`, `login`, `logout`, `account` | Active provider selection and account actions. The host resolves the executable and validates the selected provider. |
| Both directions | `account-quota` | A request ID correlates the dialog request with the active provider name, status and available quota windows. Reset times use Unix seconds. Copilot also reports counts and unlimited entitlements when available. |
| Host to Webview | `quota-indicator` | Latest quota windows for the active account. The toolbar uses them to show or clear the quota warning. |
| Webview to host | `claude-native-usage` | Opens Claude Code in a terminal to consult `/usage` for the connected account. |
| Webview to host | `send`, `stop`, `models` | Conversation identifier, text, image data URLs, optional attached text, prior transcript, instructions, model, effort and permission mode. |
| Host to Webview | `models`, `sent`, `delta`, `reply`, `activity`, `usage`, `done` | Shared provider events. Item identifiers correlate response and tool updates within a turn. Activity can include tool kind, a short description, execution metrics and reported file changes. Usage fields depend on the adapter. |
| Both directions | `image-preview` | Request ID and local image path, with an optional bounded data URL in the reply. The host resolves the real path inside a local workspace folder. |
| Host to Webview | `turn-waiting` | Indicates a pending VS Code approval or question for the active turn. The terminal `done` event carries the elapsed milliseconds when the provider started the turn. It can flag unconfirmed cancellation so the Webview pauses queued follow-ups. |
| Both directions | `provider-history`, `provider-thread` | Codex thread summaries for the current workspace and the latest messages read on demand. A subsequent send can reference a listed thread ID to resume that session. |
| Both directions | `history-load`, `history-action` | Persisted entries or a confirmed rename or deletion. |
| Webview to host | `history-save`, `selection`, `export` | Local history snapshot, request for editor text or user-selected file export. |
| Webview to host | `open-file-link` | The clicked local path, optionally with a line and column. The host opens the file in a trusted VS Code window. |

## Storage

| Location | Data |
| --- | --- |
| VS Code global state | `activeProvider` and `approvalDefaults` for Codex and Claude Code |
| VS Code workspace state | `chatHistorySnapshot` stores the persistence setting and entries together. Older installations can load `chatHistoryEnabled` and `chatHistory`. |
| Webview memory | Conversations, drafts, queued follow-ups, attached contents, transient tool details and per-conversation permission selections |
| Provider CLI | Authentication, native sessions and provider-controlled retention |

Each history entry is keyed by a stable conversation ID. Entries carry a provider, title, archive and pin flags, optional instructions, ordered records, `createdAt` and `updatedAt` timestamps in Unix milliseconds, and a `lastMessageId` pointer. Records distinguish user messages, assistant messages and tool or turn metadata. New user messages include `sentAt` in Unix milliseconds. Older entries can lack dates. The saved projection omits image payloads, attached file contents and tool previews. The host limits a history snapshot to 16,000,000 serialized characters. Codex thread references identify listed sessions in the Webview. Raw protocol payloads stay inside their adapters. Conversation export supports Markdown and JSON and excludes binary attachments.

## Trust boundaries

The Webview content security policy restricts resources to the extension's permitted sources and permits data URLs for local image previews. Provider output is rendered as text or explicitly constructed elements. Sign-in remains in the provider CLI, and chat messages and selected context are processed under the provider's own configuration and retention terms.
