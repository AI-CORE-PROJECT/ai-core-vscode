# AI-CORE for VS Code

AI-CORE for VS Code is a companion project that brings Codex, Claude Code, and GitHub Copilot into one sidebar chat with AI-CORE workflows. The extension lives in its own repository. The local AI-CORE installation remains the source of truth for agents, skills, commands, workflow rules, and configuration.

## Documentation

Start with the [documentation index](docs/INDEX.md) for the chat guide, architecture,
data contracts and local installation. See the [project overview](docs/PROJECT.md) for
the distinction between implemented features and the roadmap.

## Product scope

- Run a conversation with the selected agent and model. Keep conversation history, stream replies, and support cancellation.
- Use VS Code context such as active files, selections, and diagnostics. Display tool activity, respond to approval requests, and review file changes as diffs.
- Discover personal resources in `agents/` and `skills/` and built-in resources in `engine/core/agents/` and `engine/core/skills/` under the AI-CORE root. Keep AI-CORE's existing activation, routing, and permission rules.
- Own the slash menu. Show a command's name, description, and source. Merge AI-CORE commands with the commands supported by the active agent, and disambiguate name collisions.
- Show account quota, reset times, and session usage when the active provider exposes those values. Use the provider's official integration for authentication, capabilities, and usage reporting.
- Keep command discovery and provider adapters independent of VS Code APIs so a separate AI-CORE desktop client can reuse them later.

Chat uses Codex App Server, the Claude Code streaming CLI and Copilot CLI over ACP. Account quotas remain separate from per-turn usage.

## Planned milestone

Open the sidebar in a development window and connect one agent. Type `/cre`, see `/create-agent` with its AI-CORE description, invoke it against the current workspace, and receive the existing brief questions. Continue in the same conversation. Resolve the command from the local AI-CORE installation, which defaults to `~/.ai-core`.

## Account setup

Open **Chat** and choose the provider in **Ajustes**. Open **Perfil** to view the account,
launch the CLI sign-in or sign-out, or refresh its status. The menus follow the VS Code theme.
AI-CORE remembers the provider selection in VS Code. Authentication stays with
the provider CLI.

- Codex reads the local App Server profile, including account and plan when available.
  It can use the binary bundled with the Codex extension.
- Claude Code reads the account reported by `claude auth status`.
- GitHub Copilot opens `copilot login`. Choose **Ver o cambiar cuenta en Copilot CLI**
  and use `/user` to manage the account in its terminal.

Set the corresponding executable path in AI-CORE user settings if a CLI is not
discoverable. Claude Code and GitHub Copilot require their native CLIs. Copilot
reports authentication errors when starting a session.

## Shared chat

- Stream replies, stop a turn, and prepare a retry in a new branch. An interrupted
  response remains in the transcript.
- Search, rename, archive, export or delete conversations. Copy replies or individual
  code blocks. Edit a message in a branch or regenerate its reply.
- Paste, drop or select images (up to four at 5 MB each). Copilot must advertise image
  support over ACP. Attach up to three text or code files of 32 KB each, or add selected
  editor text. Binary documents such as PDF and Word are outside this attachment format.
- Read safe Markdown, tables, highlighted code, tool activity and usage data exposed by
  the provider. Save a generated code block or export the conversation to a local file.
- Choose models and reasoning levels where the adapter reports them. Codex and Claude
  accept instructions for a new conversation. Copilot discovers model choices from its
  session when available and uses its native CLI permission settings.

New chats run in the active editor's local workspace folder, or the first local
workspace folder. An empty window uses the system temporary directory. The active
CLI configuration supplies credentials, endpoint and provider-specific defaults.
AI-CORE has no universal temperature or output-limit control across these CLIs.

## History and privacy

AI-CORE keeps the history in memory by default. **Guardar historial local** stores
conversation text and metadata in VS Code workspace storage. It excludes attachment
contents and tool previews. After a reload, the first message in a restored thread
passes a bounded text transcript to a new provider session. Provider session data and
retention are managed by each CLI. Deleting AI-CORE history does not remove that
separate data or revert actions previously executed by the provider.

## Run the starter

Open this folder in desktop VS Code and press **F5** using **Run AI-CORE Extension**. In the Extension Development Host, select **AI-CORE** in the Activity Bar.

The starter uses JavaScript and the built-in VS Code API. The extension requires no package installation. Command discovery is part of the first milestone.

Run `npm run check` to validate JavaScript syntax and `npm test` to exercise simulated provider sessions.
