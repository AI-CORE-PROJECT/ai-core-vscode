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

function setFormula(element, source) {
    element.title = source;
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
    ['✅✔☑✓', 'circle-check', 'Correcto', 'success'],
    ['❌✖❎✗', 'circle-x', 'Error', 'error'],
    ['⚠🟡', 'triangle-alert', 'Advertencia', 'warning'],
    ['ℹ', 'info', 'Información'], ['💡', 'lightbulb', 'Consejo'],
    ['❓', 'circle-help', 'Pregunta'], ['⏳🕒', 'clock', 'Pendiente'],
    ['📌', 'pin', 'Nota'], ['🚀', 'rocket', 'Inicio'], ['✨', 'sparkles', 'Novedad'],
    ['🎯', 'target', 'Objetivo'], ['🔧', 'wrench', 'Ajustes'], ['📄', 'file-text', 'Archivo'],
].flatMap(([characters, ...spec]) => Array.from(characters, character => [character, spec])));

const branchMention = /^(?:ramas?|branches|branch|\u5206\u652f)$/iu;
const repositoryMention = /^(?:repositorios?|repositor(?:y|ies)|\u4ed3\u5e93)$/iu;

function appendProse(container, text) {
    const fragments = text.split(/((?:[✅✔☑✓❌✖❎✗⚠🟡ℹ💡❓⏳🕒📌🚀✨🎯🔧📄]\uFE0F?|(?<![\p{L}\p{N}_])(?:ramas?|branches|branch|repositorios?|repositor(?:y|ies))(?![\p{L}\p{N}_])|\u5206\u652f|\u4ed3\u5e93))/giu);
    let previousIcon;
    let spacing = '';
    for (const fragment of fragments) {
        if (!fragment) continue;
        if (previousIcon && /^[ \t]+$/.test(fragment)) {
            spacing = fragment;
            continue;
        }
        const mention = branchMention.test(fragment) ? 'git-branch' :
            repositoryMention.test(fragment) ? 'book' : undefined;
        const spec = proseIcons.get(fragment.replace(/\uFE0F$/, '')) ?? (mention ? [mention] : undefined);
        if (previousIcon && previousIcon === spec?.[0]) {
            spacing = '';
            continue;
        }
        if (spacing) container.append(spacing);
        spacing = '';
        previousIcon = mention ? undefined : spec?.[0];
        if (spec) {
            const [name, label, tone] = spec;
            const glyph = document.createElement('span');
            glyph.className = 'prose-icon';
            glyph.dataset.tone = tone || 'neutral';
            if (mention) {
                glyph.setAttribute('aria-hidden', 'true');
            } else {
                glyph.setAttribute('role', 'img');
                glyph.setAttribute('aria-label', uiText(label));
                glyph.title = uiText(label);
            }
            glyph.append(icon('lucide-' + name));
            container.append(glyph);
            if (mention) container.append(' ' + fragment);
        } else {
            container.append(fragment);
        }
    }
    if (spacing) container.append(spacing);
}

function appendInline(container, text, format = true) {
    const tokens = /(:codex-file-citation\{[^}\n]+\}|`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*|~~[^~\n]+~~|\$[^$\n]+\$|\[[^\]\n]+\]\((?:<[^>\n]+>|(?:[^()\n]|\([^()\n]*\))+)\)|https?:\/\/[^\s<>"`]+|file:\/\/\/[^\s<>"`]+)/gi;
    for (const token of text.split(tokens)) {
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
            code.textContent = value;
            const branch = /^(?:main|master|(?:origin|upstream|refs\/(?:heads|remotes))\/[\w./-]+)$/.test(value);
            const commit = /^[0-9a-f]{7,40}$/i.test(value) && /[a-f]/i.test(value);
            if (branch || commit) {
                const reference = document.createElement('span');
                reference.className = 'git-reference';
                reference.append(icon(branch ? 'lucide-git-branch' : 'lucide-tag'), code);
                container.append(reference);
            } else {
                container.append(code);
            }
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

function addTableRow(section, cells, tag, columns) {
    const row = document.createElement('tr');
    for (let index = 0; index < columns; index++) {
        const cell = document.createElement(tag);
        if (tag === 'th') cell.setAttribute('scope', 'col');
        const value = cells[index] ?? '';
        if (proseIcons.has(value.replace(/\uFE0F?\*?$/, ''))) cell.className = 'status-cell';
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
    let code;
    let list;
    let paragraph;
    const lines = text.split(/\r?\n/);
    for (let index = 0; index < lines.length; index++) {
        const line = lines[index];
        if (/^\s*```/.test(line)) {
            if (code) {
                code.textContent = code.textContent.slice(0, -1);
                highlightCode(code);
                code = undefined;
            } else {
                const pre = document.createElement('pre');
                code = document.createElement('code');
                code.dataset.language = line.trim().slice(3).trim().split(/\s/, 1)[0].toLowerCase();
                pre.dataset.language = codeLanguage(code.dataset.language);
                pre.append(code);
                body.append(pre);
            }
            list = paragraph = undefined;
            continue;
        }
        if (code) {
            code.textContent += line + '\n';
            continue;
        }
        const image = /^\s*!\[([^\]]*)\]\((?:<([^>]+)>|([^\s)]+))\)\s*$/.exec(line);
        if (image && addImageArtifact(body, image[1], image[2] || image[3], loadPreviews)) {
            list = paragraph = undefined;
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
                addTableRow(head, cells, 'th', cells.length);
                index += 2;
                while (index < lines.length && lines[index].includes('|') && lines[index].trim()) {
                    addTableRow(rows, tableCells(lines[index]), 'td', cells.length);
                    index++;
                }
                index--;
                table.append(head, rows);
                wrapper.append(table);
                body.append(wrapper);
                list = paragraph = undefined;
                continue;
            }
        }
        if (/^\s*(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/.test(line)) {
            body.append(document.createElement('hr'));
            list = paragraph = undefined;
            continue;
        }
        if (/^\s*\$\$/.test(line)) {
            const end = /^\s*\$\$.+\$\$\s*$/.test(line) ? index :
                lines.findIndex((entry, position) => position > index && /\$\$\s*$/.test(entry));
            if (end !== -1) {
                const formula = document.createElement('div');
                formula.className = 'math-source math-block';
                setFormula(formula, lines.slice(index, end + 1).join('\n')
                    .replace(/^\s*\$\$|\$\$\s*$/g, '').trim());
                body.append(formula);
                index = end;
                list = paragraph = undefined;
                continue;
            }
        }
        const item = /^\s*(?:([-*+])|(\d+)[.)])\s+(.+)$/.exec(line);
        if (item) {
            const tag = item[2] ? 'OL' : 'UL';
            if (list?.tagName !== tag) {
                list = document.createElement(tag);
                if (item[2]) list.start = Number(item[2]);
                body.append(list);
            }
            const entry = document.createElement('li');
            appendInline(entry, item[3]);
            list.append(entry);
            paragraph = undefined;
            continue;
        }
        list = undefined;
        if (!line.trim()) {
            paragraph = undefined;
            continue;
        }
        if (/^>\s?/.test(line)) {
            const quote = document.createElement('blockquote');
            appendInline(quote, line.replace(/^>\s?/, ''));
            while (/^>\s?/.test(lines[index + 1] ?? '')) {
                quote.append(document.createElement('br'));
                appendInline(quote, lines[++index].replace(/^>\s?/, ''));
            }
            body.append(quote);
            paragraph = undefined;
            continue;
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
