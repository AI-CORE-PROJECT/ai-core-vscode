# Changes

- The approval menu opens above the composer in a native popover so the scrollable composer does not clip the permission options.

- The transcript scrolls independently of the composer. History loads on startup, including recent native Codex sessions from the open workspace. Local AI-CORE history is enabled by default where no preference exists.

- The composer queues follow-up instructions during streaming and can request cancellation to prioritize a redirection. The transcript scrolls to the final result when a turn ends. See the [chat guide](features/chat.md#compose-and-follow-a-response).

- Turn activity prioritizes failures, condenses successful command runs and bounds output previews. A **Cambios en archivos** card groups available diffs, and workspace image artifacts can render as thumbnails. See the [chat guide](features/chat.md#compose-and-follow-a-response).

- The settings dialog exposes all three end-of-turn notification modes. The chat guide describes Codex output across VS Code and CLI.

- The settings dialog groups preferences and active account details, shows available quota, and applies preference edits through **Guardar cambios**.

- The composer groups model and effort settings in one menu. The active provider appears in the header. The attachment menu can add text files from open editor tabs.

- The sidebar opens on conversation history. Threads can be pinned, duplicated and exported as JSON. Returning to history keeps the current turn running and retains drafts and scroll positions during the sidebar session.
- Web and file links show their destination on hover or keyboard focus. The composer accepts the next draft while the current turn runs.
- Message actions appear below the message on hover or keyboard focus. Each turn uses a single expandable activity row that shows the elapsed time when the turn ends. See the [chat guide](features/chat.md#compose-and-follow-a-response).
