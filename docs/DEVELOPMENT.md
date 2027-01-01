# Development and local installation

## Run from the workspace

1. Open the repository in a supported desktop VS Code release with workspace trust enabled.
2. Press **F5** and choose **Run AI-CORE Extension**.
3. In the Extension Development Host, select **AI-CORE** in the Activity Bar.
4. Open **Ajustes → Cuenta**, choose a provider, sign in if needed and save your selection.

The launch configuration passes the current repository as the extension development path. See [.vscode/launch.json](../.vscode/launch.json).

## Verify a change

Run from the repository root with Node.js available.

```text
npm ci
npm run check
npm test
```

Use `npm run test:vscode` to launch a separate VS Code profile with a temporary workspace. Set `VSCODE_EXECUTABLE` to the desktop executable if it is outside the default installation. The suite exercises real editor edits, undo/redo and a webview driven by synthetic provider events.

Use `npm run test:providers` for CLI availability and account checks, Codex model discovery and ephemeral thread creation without sending prompts. Set `AI_CORE_CODEX`, `AI_CORE_CLAUDE` or `AI_CORE_COPILOT` for executables outside PATH. No identity or authentication values are logged.

The unit tests use synthetic messages for Claude streaming, permissions and resumption, Copilot ACP negotiation and cancellation, and Codex restored context and permissions. They do not authenticate with live providers. For a live smoke test, open a chat with each configured CLI, send a harmless prompt, stop a second turn and verify one attachment and one permission path where supported. See [the provider tests](../test/provider-chat.test.js).

## Install a VSIX

Build a fresh package from the repository root with Node.js and the VS Code CLI available. This PowerShell example uses the version in [package.json](../package.json). The content and image base URLs let VSCE resolve relative README links during packaging.

```powershell
$version = (Get-Content -Raw -Encoding utf8 package.json | ConvertFrom-Json).version
$vsix = Join-Path (Get-Location) "ai-core-vscode-$version.vsix"
npx --yes @vscode/vsce package --allow-missing-repository --baseContentUrl "https://github.com/AI-CORE-PROJECT/ai-core-vscode/blob/main" --baseImagesUrl "https://raw.githubusercontent.com/AI-CORE-PROJECT/ai-core-vscode/main" --out $vsix
```

After a successful build, install the VSIX with **Extensions: Install from VSIX** or run the following commands.

```powershell
code --install-extension $vsix --force
code --list-extensions --show-versions | Select-String '^ai-core\.ai-core-vscode@'
```

Verify that the installed version matches the manifest. Then remove older AI-CORE VSIX packages from the repository root, following the [local installation rule](../AGENTS.md). Reload any open VS Code window to load the installed build.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| CLI is unavailable | Set the provider executable path in user settings. For Codex, the extension can also discover the binary bundled with the Codex extension. |
| The account is disconnected | With no confirmed sessions, select a provider on the sign-in screen. For additional accounts, use **Ajustes → Cuenta** to launch the provider login, then refresh. Copilot verifies authentication when opening an ACP session. |
| Copilot rejects an image | Use a CLI build and session that advertises ACP image support or send the message without the image. |
| A source change is absent after launch | Check whether the window is the Development Host or is using an installed VSIX. Rebuild and reinstall to update the installed copy. |
