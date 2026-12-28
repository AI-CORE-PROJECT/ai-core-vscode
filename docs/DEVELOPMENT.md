# Development and local installation

## Run from the workspace

1. Open the repository in a supported desktop VS Code release with workspace trust enabled.
2. Press **F5** and choose **Run AI-CORE Extension**.
3. In the Extension Development Host, select **AI-CORE** in the Activity Bar.
4. Choose a provider in **Ajustes**, then open **Perfil** to sign in or refresh the account.

The launch configuration passes the current repository as the extension development path. See [.vscode/launch.json](../.vscode/launch.json).

## Verify a change

Run from the repository root with Node.js available.

```text
npm run check
npm test
```

The automated tests use synthetic messages for Claude streaming, permissions and resumption, Copilot ACP negotiation and cancellation, and Codex restored context and permissions. They do not authenticate with live providers. For a live smoke test, open a chat with each configured CLI, send a harmless prompt, stop a second turn and verify one attachment and one permission path where supported. See [the provider tests](../test/provider-chat.test.js).

## Install a VSIX

Build a fresh package from the workspace using the version in [package.json](../package.json). The package must include the extension manifest, runtime modules and Webview assets. Install the resulting VSIX using **Extensions: Install from VSIX** or the VS Code CLI.

```text
code --install-extension <path-to-current-vsix> --force
code --list-extensions --show-versions
```

Verify the entry for `ai-core.ai-core-vscode` and the manifest version. Then remove older AI-CORE VSIX packages from the repository root, following the [local installation rule](../AGENTS.md). Reload any open VS Code window to load the installed build.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| CLI is unavailable | Set the provider executable path in user settings. For Codex, the extension can also discover the binary bundled with the Codex extension. |
| The account is disconnected | Use **Perfil** to launch the provider login, then refresh. Copilot verifies authentication when opening an ACP session. |
| Copilot rejects an image | Use a CLI build and session that advertises ACP image support or send the message without the image. |
| A source change is absent after launch | Check whether the window is the Development Host or is using an installed VSIX. Rebuild and reinstall to update the installed copy. |
