<div align="center">
  <img src="media/ai-core.png" alt="" width="88">
  <h1>AI-CORE for VS Code</h1>
  <p>
    Chat with your coding agent and review its changes in the editor.
    <br>
    <a href="https://github.com/AI-CORE-PROJECT/AI-CORE">AI-CORE</a> &middot;
    <a href="#quickstart"><strong>Quickstart</strong></a> &middot;
    <a href="#try-a-workflow">Try a workflow</a> &middot;
    <a href="#supported-providers">Supported providers</a> &middot;
    <a href="docs/INDEX.md">Documentation</a>
  </p>
</div>

AI-CORE brings Codex, Claude Code and GitHub Copilot CLI into one VS Code sidebar. Attach an unsaved edit, follow the commands your agent runs and open the resulting changes in a native diff. Each provider uses its own local client and account.

## Quickstart

Use desktop VS Code 1.100 or later. **Already have a VSIX?** Run **Extensions: Install from VSIX** in the Command Palette, select the file and skip to [Start your first chat](#start-your-first-chat).

### Install from source

You need Git, Node.js 22 or later with npm, and the VS Code `code` command on your PATH. Open a terminal in a folder where you want to download the project. Copy and paste the block for your system.

**Windows · PowerShell**

```powershell
& {
    git clone https://github.com/AI-CORE-PROJECT/ai-core-vscode.git
    if ($LASTEXITCODE -ne 0) { return }
    Set-Location ai-core-vscode -ErrorAction Stop
    npx.cmd --yes @vscode/vsce package --out ai-core.vsix
    if ($LASTEXITCODE -eq 0) { code --install-extension ./ai-core.vsix }
}
```

**macOS and Linux · Terminal**

```sh
git clone https://github.com/AI-CORE-PROJECT/ai-core-vscode.git &&
cd ai-core-vscode &&
npx --yes @vscode/vsce package --out ai-core.vsix &&
code --install-extension ./ai-core.vsix
```

If VS Code is already open, run **Developer: Reload Window** from the Command Palette. For an existing checkout, see the [local installation guide](docs/DEVELOPMENT.md#install-a-vsix).

### Start your first chat

1. Have npm on PATH if you need to download a [supported provider](#supported-providers) client.
2. Open a trusted workspace and select **AI-CORE CHAT** in the Activity Bar.
3. In the AI-CORE sidebar, open **Settings → Account**, choose your provider, click its sign-in button and finish in the browser. Save your selection. Missing clients are downloaded privately on sign-in.
4. Start a conversation. Use **+** to attach context, **Enter** to send and **Shift+Enter** for a new line.

AI-CORE follows VS Code's display language by default. To choose English, Spanish or Simplified Chinese, open **Settings → Preferences** in the AI-CORE sidebar.

## Try a workflow

Open a file with a small bug. Select the affected code, attach the selection with **+** and send a focused request.

> Fix the empty-input case in this function. Keep the existing behavior for valid input. Run the relevant test and tell me what passed.

Expand the turn to inspect commands and output. Select a modified file to open its diff, or review the full set of changes above the message box. When a checkpoint is available, you can revert or reapply an edit and inspect the result before saving. A Git comparison against HEAD can include earlier work in the same file.

While the agent works, queue a follow-up or answer a permission request. With local history enabled, drafts and pending messages survive a restart. Recovered queues wait for you to resume them.

### Use AI-CORE tools

If you have [AI-CORE](https://github.com/AI-CORE-PROJECT/AI-CORE) installed in `~/.ai-core`, type `/` to find built-in and personal agents and skills. The extension indexes the catalog locally at startup. Choose a suggestion with **Tab** or **Enter**, add your instructions and send when ready. [Command guide](docs/features/chat.md#find-agents-and-skills)

### Share links and files

Paste several URLs alongside your instructions. Each link appears inline in the draft. Hover to preview a link or use **Ctrl+click** (**Cmd+click** on macOS) to open it. Attach files from the Explorer, add open tabs with unsaved edits or paste images when the selected model supports them.

## Supported providers

| Provider | Connection | Available controls |
| --- | --- | --- |
| Codex | Codex App Server, including the executable bundled with the Codex extension when found | Models and effort levels reported by App Server, structured questions, manual approval, automatic review and full access |
| Claude Code | Claude Code CLI, with account status reported by `claude auth status` | Models and effort levels from the CLI initialization response, with Sonnet, Opus and Haiku as a fallback, structured questions and native permission modes |
| GitHub Copilot CLI | ACP-capable Copilot CLI, with account management in its terminal | Account status when available, ACP model selection, session image support, active model effort options and permission requests |

If automatic discovery fails, set the absolute executable path in VS Code user settings using `aiCore.codexExecutable`, `aiCore.claudeExecutable` or `aiCore.copilotExecutable`.

The model menu shows the options reported by the selected client. Hover over the usage indicator to check available quota. To change providers mid-task, choose **Continue with another agent** from the conversation menu, review the generated summary and send it to the next provider.

## Documentation

- [Chat guide](docs/features/chat.md) for accounts, shortcuts, queues, permissions and provider differences.
- [Development and local installation](docs/DEVELOPMENT.md) for building a VSIX, running the extension and verifying changes.
- [Architecture](docs/ARCHITECTURE.md) and [documentation index](docs/INDEX.md) for contributor references.
- [Changelog](docs/CHANGES.md) for recent changes.

Run `npm run check` and `npm test` from the repository root. Use `npm run test:vscode` to test the webview and editor in an isolated VS Code instance, or `npm run test:providers` for CLI checks without sending a prompt.

## License

Released under the [MIT License](LICENSE), matching the [AI-CORE project](https://github.com/AI-CORE-PROJECT/AI-CORE#license).
