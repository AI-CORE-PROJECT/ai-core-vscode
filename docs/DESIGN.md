# Sidebar design

- The toolbar has controls for new chat, settings and profile. Settings, profile and permissions use compact popup panels.
- The start screen shows recent conversations when available. The empty chat area displays the same [AI-CORE SVG](../media/ai-core.svg) used by the Activity Bar.
- A conversation shows its title and actions above a scrolling transcript. User messages appear in right-aligned bubbles. Assistant responses use the main column. Tool activity appears in expandable entries.
- The composer stays at the bottom. Attachment previews can be removed before sending. The permission and model controls reflect the active integration.
- The Webview uses VS Code theme variables for menu, text, input and selection colors. Icons use the current foreground color where appropriate. Buttons have text or accessible labels, and overlay panels support keyboard dismissal.
- The Webview renders permitted Markdown elements through DOM nodes and text. Long code and wide tables scroll within their containers.

The source of truth is the [Webview template](../src/extension.js), [shared styles](../media/chat.css) and [rendering code](../media/chat.js). The logo change described here is present in the workspace source and requires a fresh package to reach an installed copy.
