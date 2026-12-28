# Local VS Code installation

When the user requests installation of AI-CORE, build a fresh VSIX from the current workspace using the version in package.json. Install it locally in VS Code and verify the installed extension ID and version. After verification, delete older ai-core-vscode-<version>.vsix packages from the repository root and keep the newly generated package. Leave unrelated VSIX files alone.

## UTF-8

Save source files, Webview assets and documentation as UTF-8. Before completing
a change, verify the encoding and review modified user-facing text for broken
accents, replacement characters and question marks substituted for letters.
Follow the [UI text and separator rules](docs/DESIGN.md#visible-text-and-separators) for visible labels and metadata.
