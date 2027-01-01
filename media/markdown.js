function readableFormula(source) {
    const symbols = {
        times: '\u00d7', cdot: '\u00b7', div: '\u00f7', pm: '\u00b1',
        neq: '\u2260', leq: '\u2264', geq: '\u2265', approx: '\u2248', infinity: '\u221e', infty: '\u221e',
    };
    const superscript = '\u2070\u00b9\u00b2\u00b3\u2074\u2075\u2076\u2077\u2078\u2079';
    return source.replace(/\\(?:text|mathrm|operatorname)\{([^{}]*)\}/g, '$1')
        .replace(/\\([%&#_$])/g, '$1')
        .replace(/\\(times|cdot|div|pm|neq|leq|geq|approx|infty|infinity)\b/g, (_, name) => symbols[name])
        .replace(/\^(?:\{(\d+)\}|(\d))/g, (_, group, digit) =>
            [...(group ?? digit)].map(value => superscript[Number(value)]).join(''));
}

function setFormula(element, source, displayMode = false) {
    if (typeof katex !== 'undefined' && source.length <= 8000) {
        try {
            katex.render(source, element, { displayMode, output: 'mathml', trust: false, maxExpand: 1000, maxSize: 10 });
            return;
        } catch { /* Keep incomplete or unsupported formulas readable. */ }
    }
    element.dataset.tooltip = source;
    element.textContent = readableFormula(source);
}

// Common extensionless project files, optionally followed by an editor location.
function projectReference(text) {
    return /^(?:(?:[\w.-]+)[\\/])*(?:LICENSE|LICENCE|COPYING|NOTICE|README|CHANGELOG|CONTRIBUTING|AUTHORS|Makefile|Dockerfile|Jenkinsfile|Procfile|Gemfile|CMakeLists\.txt|\.(?:gitignore|gitattributes|editorconfig|dockerignore|env(?:\.example)?))(?::L?\d+(?::\d+)?|#L\d+)?$/i.test(text);
}

function inlineFile(text) {
    return projectReference(text) ||
        /^(?:[\w@.-]+[\\/])*[\w@.-]+\.(?:[cm]?[jt]sx?|mdx?|jsonc?|ya?ml|toml|css|scss|html?|xml|svg|txt|py|rs|go|java|cs|cpp|h|c|rb|php|sh|ps1|sql|vue|svelte|ini|lock|diff|patch)$/i.test(text);
}

const proseIcons = new Map([
    ['🟢', 'circle-check', 'Completado', 'success'],
    ['🔵', 'activity', 'En curso'],
    ['🔴', 'circle-x', 'Bloqueado', 'error'],
    ['🟠⚪', 'clock', 'Pendiente'],
    ['→', 'arrow-right', '→'],
    ['✅✔☑✓', 'circle-check', 'Correcto', 'success'],
    ['❌✖❎✗', 'circle-x', 'Error', 'error'],
    ['⚠🟡', 'triangle-alert', 'Advertencia', 'warning'],
    ['ℹ', 'info', 'Información'], ['💡', 'lightbulb', 'Consejo'],
    ['❓', 'circle-help', 'Pregunta'], ['⏳🕒', 'clock', 'Pendiente'],
    ['📌', 'pin', 'Nota'], ['🚀', 'rocket', 'Inicio'], ['✨', 'sparkles', 'Novedad'],
    ['🎯', 'target', 'Objetivo'], ['🔧', 'wrench', 'Ajustes'], ['📄', 'file-text', 'Archivo'],
].flatMap(([characters, ...spec]) => Array.from(characters, character => [character, spec])));

const proseIconPattern = new RegExp('([' + [...proseIcons.keys()].join('') + ']\\uFE0F?)', 'gu');
const tableStatuses = new Map([
    ['completado', '🟢'], ['completed', '🟢'], ['已完成', '🟢'],
    ['en curso', '🔵'], ['en progreso', '🔵'], ['in progress', '🔵'], ['进行中', '🔵'],
    ['bloqueado', '🔴'], ['blocked', '🔴'], ['已阻塞', '🔴'],
    ['pendiente', '🟠'], ['pending', '🟠'], ['待处理', '🟠'],
    ['en revisión', '🕒'], ['in review', '🕒'], ['sin iniciar', '⚪'], ['not started', '⚪'],
]);

const measurement = /(?<![\p{L}\p{N}_:.\/])(?:(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?|\d+(?:[.,]\d+)?[ \t\u00a0]*(?:%|µs|ms|s|segs?|segundos?|seconds?|mins?|minutos?|minutes?|h|hrs?|horas?|hours?|días?|days?|[kmgt]?i?b(?:\/s)?|bytes?|px|rem|em|mm|cm|m|km|kg|g|°[cf]|[kmg]?hz))(?![\p{L}\p{N}_]|[.:]\d)/giu;

function appendMeasuredText(container, text) {
    let start = 0;
    for (const match of text.matchAll(measurement)) {
        if (match.index > start) container.append(text.slice(start, match.index));
        const code = document.createElement('code');
        code.textContent = match[0];
        container.append(code);
        start = match.index + match[0].length;
    }
    if (start < text.length) container.append(text.slice(start));
}

function appendProse(container, text, measure = true) {
    // Match whole emoji sequences before the single-character icon lookup.
    text = text.replace(/\p{RGI_Emoji}|(?<!\S)(?:[:;]-?[\(\)DP]|->|=>)(?!\S)/gv, token => {
        if (token === '->' || token === '=>') return '\u2192';
        return proseIcons.has(token.replace(/\uFE0F$/, '')) ? token : '\u2728';
    });
    const fragments = text.split(proseIconPattern);
    let previousIcon;
    let spacing = '';
    for (const fragment of fragments) {
        if (!fragment) continue;
        if (previousIcon && /^[ \t]+$/.test(fragment)) {
            spacing = fragment;
            continue;
        }
        const spec = proseIcons.get(fragment.replace(/\uFE0F$/, ''));
        if (previousIcon && previousIcon === spec?.[0]) {
            spacing = '';
            continue;
        }
        if (spacing) container.append(spacing);
        spacing = '';
        previousIcon = spec?.[0] === 'arrow-right' ? undefined : spec?.[0];
        if (spec) {
            const [name, label, tone] = spec;
            const glyph = document.createElement('span');
            glyph.className = 'prose-icon';
            glyph.dataset.tone = tone || 'neutral';
            glyph.setAttribute('role', 'img');
            glyph.setAttribute('aria-label', uiText(label));
            if (name !== 'arrow-right') glyph.dataset.tooltip = uiText(label);
            glyph.append(icon('lucide-' + name));
            container.append(glyph);
        } else {
            if (measure) appendMeasuredText(container, fragment);
            else container.append(fragment);
        }
    }
    if (spacing) container.append(spacing);
}

function appendInline(container, text, format = true) {
    const tokens = /(:codex-file-citation\{[^}\n]+\}|`[^`\n]+`|\*{3}[^*\n]+\*{3}|\*\*[^*\n]+\*\*|\*[^*\n]+\*|~~[^~\n]+~~|\\\(.+?\\\)|\$[^$\n]+\$|\[[^\]\n]+\]\((?:<[^>\n]+>|(?:[^()\n]|\([^()\n]*\))+)\)|https?:\/\/[^\s<>"`]+|file:\/\/\/[^\s<>"`]+)/gi;
    for (const token of text.split(tokens)) {
        if (format && /^\\\(.+\\\)$/.test(token)) {
            const formula = document.createElement('span');
            formula.className = 'math-source';
            setFormula(formula, token.slice(2, -2));
            container.append(formula);
            continue;
        }
        if (format && /^\*{3}[^*]+\*{3}$/.test(token)) {
            const strong = document.createElement('strong');
            const emphasis = document.createElement('em');
            appendInline(emphasis, token.slice(3, -3));
            strong.append(emphasis);
            container.append(strong);
            continue;
        }
        if (token.startsWith(':codex-file-citation{')) {
            const path = /\bpath="([^"]+)"/.exec(token)?.[1];
            const line = /\bline=(\d+)/.exec(token)?.[1];
            if (path && addInlineLink(container, shortActivityPath(path) + (line ? ':' + line : ''),
                path + (line ? ':' + line : ''))) continue;
            if (path) container.append(path);
            continue;
        }
        const link = /^\[([^\]]+)\]\((.+)\)$/.exec(token);
        if (link) {
            const [, label, destination] = link;
            const target = destination.replace(/^<(.+)>$/, '$1');
            const pathLabel = label === target || inlineFile(label) || /^(?:file:\/\/\/|[a-z]:[\\/]|\/)/i.test(label);
            if (addInlineLink(container, label, target, { proseLabel: !pathLabel })) continue;
        }
        if (/^(?:https?:\/\/|file:\/\/\/)/i.test(token)) {
            const target = token.replace(/[.,!?;:)\]]+$/, '');
            if (addInlineLink(container, target, target)) {
                container.append(token.slice(target.length));
                continue;
            }
        }
        if (format && token.startsWith('`') && token.endsWith('`') && token.length > 2) {
            const value = token.slice(1, -1);
            if (inlineFile(value) && addInlineLink(container, value, value, { implicit: true })) continue;
            if (/^(?:[a-z]:[\\/]|\/[a-z]:\/|file:\/\/\/)/i.test(value) && addInlineLink(container, value, value, { implicit: true })) continue;
            if (/^[^<>\r\n]+\.[\w-]+(?::L?\d+|#L\d+)$/i.test(value) && addInlineLink(container, value, value, { implicit: true })) continue;
            const code = document.createElement('code');
            const branch = /^(?:main|master|(?:origin|upstream|refs\/(?:heads|remotes)|feat(?:ure)?|fix|bugfix|hotfix|release|chore|docs|refactor|test|perf|build|ci|style)\/[\w./-]+)$/.test(value);
            const commit = /^[0-9a-f]{7,40}$/i.test(value) && /[a-f]/i.test(value);
            if (branch || commit) {
                code.className = 'git-reference';
                const label = document.createElement('span');
                label.textContent = value;
                code.append(icon(branch ? 'lucide-git-branch' : 'lucide-tag'), label);
            } else {
                code.textContent = value;
            }
            container.append(code);
        } else if (format && token.startsWith('**') && token.endsWith('**') && token.length > 4) {
            const strong = document.createElement('strong');
            appendInline(strong, token.slice(2, -2));
            container.append(strong);
        } else if (format && (/^\*[^*]+\*$/.test(token) || /^~~[^~]+~~$/.test(token) || /^\$[^$]+\$$/.test(token))) {
            const tag = token[0] === '*' ? 'em' : token[0] === '~' ? 'del' : 'span';
            const element = document.createElement(tag);
            const trim = tag === 'del' ? 2 : 1;
            const value = token.slice(trim, -trim);
            if (tag === 'span') {
                element.className = 'math-source';
                setFormula(element, value);
            } else appendProse(element, value);
            container.append(element);
        } else {
            if (format) appendProse(container, token);
            else container.append(token);
        }
    }
}

function appendDiffLines(container, source) {
    for (const [index, line] of source.split('\n').entries()) {
        const span = document.createElement('span');
        span.className = /^\+(?!\+\+)/.test(line) ? 'diff-added'
            : /^-(?!--)/.test(line) ? 'diff-removed' : line.startsWith('@@') ? 'diff-hunk' : '';
        span.textContent = (index ? '\n' : '') + line;
        container.append(span);
    }
}

function highlightCode(code) {
    const source = code.textContent;
    if (code.dataset.language === 'diff' || /^(?:diff --git |--- [^\n]+\r?\n\+\+\+ )/m.test(source)) {
        code.replaceChildren();
        appendDiffLines(code, source);
        return;
    }
    const tokens = /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/[^\n]*|\b(?:const|let|var|function|class|return|if|else|throw|new|import|from|export|async|await|for|while|def|print|true|false|null|None)\b|\b\d+(?:\.\d+)?\b)/g;
    code.replaceChildren();
    let cursor = 0;
    for (const match of source.matchAll(tokens)) {
        code.append(source.slice(cursor, match.index));
        const span = document.createElement('span');
        span.className = /^['"]/.test(match[0]) ? 'code-string'
            : match[0].startsWith('//') ? 'code-comment'
                : /^\d/.test(match[0]) ? 'code-number' : 'code-keyword';
        span.textContent = match[0];
        code.append(span);
        cursor = match.index + match[0].length;
    }
    code.append(source.slice(cursor));
}

function tableCells(line) {
    return line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, '|'));
}

function addTableRow(section, cells, tag, alignment) {
    const row = document.createElement('tr');
    for (let index = 0; index < alignment.length; index++) {
        const cell = document.createElement(tag);
        if (tag === 'th') cell.setAttribute('scope', 'col');
        cell.dataset.align = alignment[index];
        const value = cells[index] ?? '';
        if (proseIcons.has(value.replace(/\uFE0F?\*?$/, ''))) cell.className = 'status-cell';
        const status = tag === 'td' && tableStatuses.get(value.toLowerCase());
        if (status) {
            const [name, , tone] = proseIcons.get(status);
            const glyph = document.createElement('span');
            glyph.className = 'prose-icon';
            glyph.dataset.tone = tone || 'neutral';
            glyph.append(icon('lucide-' + name));
            cell.append(glyph, ' ');
        }
        appendInline(cell, value);
        row.append(cell);
    }
    section.append(row);
}

const codeLanguageNames = new Map([
        ['js', 'JavaScript'], ['javascript', 'JavaScript'], ['ts', 'TypeScript'], ['typescript', 'TypeScript'],
        ['md', 'Markdown'], ['markdown', 'Markdown'], ['py', 'Python'], ['python', 'Python'],
        ['ps1', 'PowerShell'], ['powershell', 'PowerShell'], ['sh', 'Shell'], ['bash', 'Bash'],
        ['cs', 'C#'], ['csharp', 'C#'], ['cpp', 'C++'], ['diff', 'Diff'], ['patch', uiText('Parche')],
        ['text', uiText('Texto')], ['plaintext', uiText('Texto')], ['', uiText('Código')],
]);

function codeLanguage(value) {
    if (/^(jsonc?|html|xml|css|scss|sql|yaml|toml|jsx|tsx|php|svg)$/.test(value)) return value.toUpperCase();
    return codeLanguageNames.get(value) ?? value[0].toUpperCase() + value.slice(1);
}

function renderReply(body, text, loadPreviews = true) {
    for (const [id, { figure }] of artifactPreviews) {
        if (body.contains(figure)) artifactPreviews.delete(id);
    }
    body.replaceChildren();
    renderBlocks(body, text.split(/\r?\n/), loadPreviews);
}

const streamingContainers = new Set(['p', 'blockquote', 'ul', 'ol', 'li', 'pre', 'code',
    'div', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'strong', 'em', 'del',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

function updateStreamingReply(body, text, loadPreviews = false) {
    const next = document.createElement('div');
    next.dataset.streamingDraft = '';
    renderBlocks(next, text.split(/\r?\n/), loadPreviews);
    updateStreamingChildren(body, next);
}

function finalizeStreamingReply(reply) {
    if (reply.finalText === reply.text) return;
    updateStreamingReply(reply.body, reply.text, true);
    reply.finalText = reply.text;
}

function updateStreamingChildren(body, next) {
    const current = [...body.childNodes];
    const incoming = [...next.childNodes];
    for (let index = 0; index < incoming.length; index++) {
        const node = current[index];
        const replacement = incoming[index];
        if (!node) {
            body.append(replacement);
        } else if (node.dataset?.fileReference && node.dataset.fileReference === replacement.dataset?.fileReference &&
            node.label === replacement.label && node.implicit === replacement.implicit &&
            node.proseLabel === replacement.proseLabel) {
            continue;
        } else if (node.nodeType === 3 && replacement.nodeType === 3) {
            if (node.data !== replacement.data) node.data = replacement.data;
        } else if (node.isEqualNode(replacement) && !node.dataset?.fileReference &&
            !node.querySelector?.('[data-file-reference]')) {
            continue;
        } else if (streamingContainers.has(node.localName) &&
            node.cloneNode(false).isEqualNode(replacement.cloneNode(false))) {
            updateStreamingChildren(node, replacement);
        } else {
            node.replaceWith(replacement);
        }
    }
    for (const node of current.slice(incoming.length)) node.remove();
}

function renderBlocks(body, lines, loadPreviews, depth = 0) {
    if (depth >= 24) {
        body.append(lines.join('\n'));
        return;
    }
    let code;
    let pre;
    const lists = [];
    let paragraph;
    for (let index = 0; index < lines.length; index++) {
        const line = lines[index];
        if (/^\s*```/.test(line)) {
            if (code) {
                code.textContent = code.textContent.slice(0, -1);
                highlightCode(code);
                if (loadPreviews && code.dataset.language === 'mermaid' && code.textContent.length <= 4000) {
                    addDiagramArtifact(pre, code.textContent);
                }
                code = undefined;
            } else {
                pre = document.createElement('pre');
                code = document.createElement('code');
                code.dataset.language = line.trim().slice(3).trim().split(/\s/, 1)[0].toLowerCase();
                pre.dataset.language = codeLanguage(code.dataset.language);
                pre.append(code);
                body.append(pre);
            }
            lists.length = 0;
            paragraph = undefined;
            continue;
        }
        if (code) {
            code.textContent += line + '\n';
            continue;
        }
        const image = /^\s*!\[([^\]]*)\]\((?:<([^>]+)>|([^\s)]+))\)\s*$/.exec(line);
        if (image && addImageArtifact(body, image[1], image[2] || image[3], loadPreviews)) {
            lists.length = 0;
            paragraph = undefined;
            continue;
        }
        if (line.includes('|') && index + 1 < lines.length) {
            const cells = tableCells(line);
            const divider = tableCells(lines[index + 1]);
            if (cells.length > 1 && cells.length === divider.length && divider.every(cell => /^:?-{3,}:?$/.test(cell))) {
                const wrapper = document.createElement('div');
                wrapper.className = 'table-scroll';
                wrapper.tabIndex = 0;
                wrapper.setAttribute('role', 'region');
                wrapper.setAttribute('aria-label', uiText('Tabla desplazable'));
                const table = document.createElement('table');
                const head = document.createElement('thead');
                const rows = document.createElement('tbody');
                const alignment = divider.map(cell => cell.endsWith(':')
                    ? cell.startsWith(':') ? 'center' : 'right' : 'left');
                addTableRow(head, cells, 'th', alignment);
                index += 2;
                while (index < lines.length && lines[index].includes('|') && lines[index].trim()) {
                    addTableRow(rows, tableCells(lines[index]), 'td', alignment);
                    index++;
                }
                index--;
                table.append(head, rows);
                wrapper.append(table);
                body.append(wrapper);
                lists.length = 0;
                paragraph = undefined;
                continue;
            }
        }
        if (/^\s*(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/.test(line)) {
            body.append(document.createElement('hr'));
            lists.length = 0;
            paragraph = undefined;
            continue;
        }
        const display = /^\s*(\$\$|\\\[)/.exec(line);
        if (display) {
            const closing = display[1] === '$$' ? /\$\$\s*$/ : /\\\]\s*$/;
            const first = line.slice(display[0].length);
            const end = closing.test(first) ? index :
                lines.findIndex((entry, position) => position > index && closing.test(entry));
            if (end !== -1) {
                const formula = document.createElement('div');
                formula.className = 'math-source math-block';
                setFormula(formula, [first, ...lines.slice(index + 1, end + 1)].join('\n')
                    .replace(closing, '').trim(), true);
                body.append(formula);
                index = end;
                lists.length = 0;
                paragraph = undefined;
                continue;
            }
        }
        const item = /^( *)(?:([-*+])|(\d+)[.)])( +)(.*)$/.exec(line.replace(/^\t+/, tabs => '    '.repeat(tabs.length)));
        if (item) {
            const indent = item[1].length;
            const tag = item[3] ? 'ol' : 'ul';
            while (lists.length && lists.at(-1).indent > indent) lists.pop();
            if (lists.at(-1)?.indent === indent && lists.at(-1).tag !== tag) lists.pop();
            let level = lists.at(-1);
            if (level?.indent !== indent) {
                const list = document.createElement(tag);
                if (item[3]) list.start = Number(item[3]);
                (level?.entry ?? body).append(list);
                level = { list, indent, tag };
                lists.push(level);
            }
            const entry = document.createElement('li');
            const task = /^\[([ xX])\](?:\s+|$)/.exec(item[5]);
            if (task) {
                entry.className = 'task-list-item';
                const checkbox = document.createElement('input');
                checkbox.type = 'checkbox';
                checkbox.checked = task[1].toLowerCase() === 'x';
                checkbox.disabled = true;
                checkbox.setAttribute('aria-label', item[5].slice(task[0].length));
                entry.append(checkbox, ' ');
            }
            appendInline(entry, item[5].slice(task?.[0].length ?? 0));
            level.list.append(entry);
            level.entry = entry;
            paragraph = undefined;
            continue;
        }
        if (!line.trim()) {
            paragraph = undefined;
            continue;
        }
        lists.length = 0;
        if (/^ {0,3}>/.test(line)) {
            const quote = document.createElement('blockquote');
            const quoted = [];
            while (/^ {0,3}>/.test(lines[index] ?? '')) {
                quoted.push(lines[index++].replace(/^ {0,3}>[ \t]?/, ''));
            }
            index--;
            renderBlocks(quote, quoted, loadPreviews, depth + 1);
            body.append(quote);
            paragraph = undefined;
            continue;
        }
        if (/^\s*<details(?: open)?>\s*$/i.test(line)) {
            const summary = /^\s*<summary>(.*?)<\/summary>\s*$/i.exec(lines[index + 1] ?? '');
            let nesting = 1;
            let end = index + 2;
            if (summary) {
                let fenced = false;
                for (; end < lines.length; end++) {
                    if (/^\s*```/.test(lines[end])) fenced = !fenced;
                    if (fenced) continue;
                    if (/^\s*<details(?: open)?>\s*$/i.test(lines[end])) nesting++;
                    if (/^\s*<\/details>\s*$/i.test(lines[end]) && --nesting === 0) break;
                }
            }
            if (summary && nesting === 0) {
                const disclosure = document.createElement('details');
                disclosure.open = / open>/i.test(line);
                const label = document.createElement('summary');
                appendInline(label, summary[1]);
                disclosure.append(label);
                renderBlocks(disclosure, lines.slice(index + 2, end), loadPreviews, depth + 1);
                body.append(disclosure);
                index = end;
                paragraph = undefined;
                continue;
            }
        }
        const heading = /^(#{1,6})\s+(.+)$/.exec(line);
        if (heading) {
            const element = document.createElement('h' + heading[1].length);
            appendInline(element, heading[2]);
            body.append(element);
            paragraph = undefined;
            continue;
        }
        if (!paragraph) {
            paragraph = document.createElement('p');
            body.append(paragraph);
        } else {
            paragraph.append('\n');
        }
        appendInline(paragraph, line);
    }
    if (code) highlightCode(code);
}
