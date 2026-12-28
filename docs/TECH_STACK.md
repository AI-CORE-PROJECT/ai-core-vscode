# Technology stack

| Layer | Technology | Source |
| --- | --- | --- |
| Extension | Desktop VS Code, extension engine constraint `^1.100.0` | [Manifest](../package.json) |
| Extension host | CommonJS JavaScript with VS Code APIs and built-in Node.js modules | [Entry point](../src/extension.js) |
| Sidebar | Webview with HTML, CSS, browser JavaScript and SVG icons | [UI script](../media/chat.js), [styles](../media/chat.css) |
| Codex | App Server over standard input and output | [Codex adapter](../src/codex-chat.js) |
| Claude Code | CLI print mode with streaming JSON | [Provider adapters](../src/provider-chat.js) |
| GitHub Copilot CLI | Agent Client Protocol (ACP) version 1 over standard input and output | [Provider adapters](../src/provider-chat.js) |
| Automated checks | `node --check` and the built-in Node.js test runner | [Manifest](../package.json), [tests](../test/provider-chat.test.js) |

The extension has no declared npm dependencies. Provider executables are separate runtime dependencies. The repository declares the VS Code engine range and does not pin CLI versions or an external Node.js version. The version in the manifest identifies the extension package.
