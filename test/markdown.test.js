const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

function node(tag) {
    return {
        tag, children: [], dataset: {},
        get textContent() { return this.children.map(child => typeof child === 'string' ? child : child.textContent).join(''); },
        set textContent(text) { this.children = [text]; },
        append(...children) { this.children.push(...children); },
        replaceChildren() { this.children = []; },
        setAttribute() {},
    };
}

test('Markdown preserves readable formula source and renders prose structure', () => {
    const source = readFileSync(join(__dirname, '../media/markdown.js'), 'utf8');
    const render = vm.runInNewContext(
        source.slice(source.indexOf('function readableFormula('), source.length) + '\nrenderReply',
        { uiText: require('../media/language').uiText, document: { createElement: node }, artifactPreviews: new Map(), addInlineLink: () => false },
    );
    const body = node('div');
    render(body, '# Heading\n\n*Italic* and ~~discarded~~.\n\n---\n\n> Quoted\n\n$$\nx^2\n$$\n\nA | B\n--- | ---\nx | y');
    assert.deepEqual(body.children.map(child => child.tag), ['h1', 'p', 'hr', 'blockquote', 'div', 'div']);
    assert.equal(body.children[1].children.find(child => child.tag === 'em').textContent, 'Italic');
    assert.equal(body.children[4].textContent, 'x\u00b2');
    assert.equal(body.children[4].dataset.tooltip, 'x^2');
    assert.equal(body.children[5].children[0].tag, 'table');
    render(body, 'Inline $a^2 + b^2 = c^2$\n\n$$\\text{Cuota libre} = 100\\%$$');
    assert.equal(body.children[0].textContent, 'Inline a\u00b2 + b\u00b2 = c\u00b2');
    assert.equal(body.children[1].textContent, 'Cuota libre = 100%');
    render(body, '```diff\n@@ -1 +1 @@\n-old\n+new\n```');
    const code = body.children[0].children[0];
    assert.deepEqual(code.children.map(line => line.className), ['diff-hunk', 'diff-removed', 'diff-added']);
    assert.equal(code.textContent, '@@ -1 +1 @@\n-old\n+new');
    render(body, '**In progress**\n\n```js\nconst value = 2;', false);
    assert.equal(body.children[0].children.find(child => child.tag === 'strong').textContent, 'In progress');
    assert.equal(body.children[1].children[0].tag, 'code');
});

test('Adjacent equivalent status symbols share an icon within each message', () => {
    const source = readFileSync(join(__dirname, '../media/markdown.js'), 'utf8');
    const append = vm.runInNewContext(source + '\nappendProse', {
        document: { createElement: node }, icon: node, uiText: value => value,
    });
    const body = node('p');
    append(body, '✅ ✔ ☑ ✓ Listo ❌✖❎✗ Error ⚠️ 🟡 Aviso ⏳ 🕒 Espera ✅ ✅ ');
    assert.deepEqual(body.children.filter(child => child.tag).map(child => child.children[0].tag),
        ['lucide-circle-check', 'lucide-circle-x', 'lucide-triangle-alert', 'lucide-clock', 'lucide-circle-check']);
    assert.equal(body.textContent, ' Listo  Error  Aviso  Espera  ');
});

test('Table statuses use Lucide once and preserve literal code', () => {
    const source = readFileSync(join(__dirname, '../media/markdown.js'), 'utf8');
    const addRow = vm.runInNewContext(source + '\naddTableRow', {
        document: { createElement: node }, icon: node, uiText: value => value,
    });
    const section = node('tbody');
    const values = ['Completado', '🔵 En progreso', '🔴 Bloqueado', '🟠 Pendiente', '⚪ Sin iniciar', '`🟢`'];
    addRow(section, values, 'td', values.map(() => 'start'));
    const cells = section.children[0].children;
    assert.deepEqual(cells.slice(0, 5).map(cell => cell.children[0].children[0].tag),
        ['lucide-circle-check', 'lucide-activity', 'lucide-circle-x', 'lucide-clock', 'lucide-clock']);
    assert.deepEqual(cells.map(cell => cell.textContent.trim()),
        ['Completado', 'En progreso', 'Bloqueado', 'Pendiente', 'Sin iniciar', '🟢']);
});

test('Branch and commit icons appear inside inline references', () => {
    const source = readFileSync(join(__dirname, '../media/markdown.js'), 'utf8');
    const render = vm.runInNewContext(source + '\nrenderReply', {
        document: { createElement: node },
        artifactPreviews: new Map(),
        icon: node,
        uiText: value => value,
        addInlineLink: () => false,
    });
    const body = node('div');
    render(body, 'La **rama** principal del repositorio. Usa `git branch`.');
    const paragraph = body.children[0];
    assert.deepEqual(paragraph.children[1].children, ['rama']);
    assert.ok(!paragraph.children.some(child => child.className === 'prose-icon'));
    assert.equal(paragraph.children.find(child => child.tag === 'code').textContent, 'git branch');

    render(body, 'Repositorio → 12:45, 2,5 segundos, 64 MB y 4px. `→ 1 ms` v1.2.3 archivo.js:12:34');
    const parts = body.children[0].children;
    assert.equal(parts.find(child => child.className === 'prose-icon').children[0].tag, 'lucide-arrow-right');
    assert.deepEqual(parts.filter(child => child.tag === 'code').map(child => child.textContent),
        ['12:45', '2,5 segundos', '64 MB', '4px', '→ 1 ms']);

    render(body, 'Subí la rama `fix/chat-rich-text-recovery` y publiqué `origin/fix/chat-rich-text-recovery` en el commit `a1b2c3d`. Versión `0.4.5`. Archivo `src/chat.js`.');
    const references = body.children[0].children.filter(child => child.className === 'git-reference');
    assert.deepEqual(references.map(({ tag, children: [glyph, label] }) => [tag, glyph.tag, label.textContent]), [
        ['code', 'lucide-git-branch', 'fix/chat-rich-text-recovery'],
        ['code', 'lucide-git-branch', 'origin/fix/chat-rich-text-recovery'],
        ['code', 'lucide-tag', 'a1b2c3d'],
    ]);
    assert.deepEqual(body.children[0].children.filter(child => child.tag === 'code' && !child.className).map(child => child.textContent), [
        '0.4.5',
        'src/chat.js',
    ]);
});

test('History uses Lucide icons without formatting measurements or leaving emoji fragments', () => {
    const source = readFileSync(join(__dirname, '../media/markdown.js'), 'utf8');
    const append = vm.runInNewContext(source + '\nappendProse', {
        document: { createElement: node }, icon: node, uiText: value => value,
    });
    const preview = node('span');
    append(preview, '\u2705 Listo en 4 ms -> panel \u{1F469}\u200D\u{1F4BB}', false);
    assert.equal(preview.textContent, ' Listo en 4 ms  panel ');
    assert.deepEqual(preview.children.filter(child => child.tag).map(child => child.children[0].tag),
        ['lucide-circle-check', 'lucide-arrow-right', 'lucide-sparkles']);
});

test('Rich replies render the sample structure and keep HTML attributes inert', () => {
    const source = readFileSync(join(__dirname, '../media/markdown.js'), 'utf8');
    const formulas = [];
    const images = [];
    const diagrams = [];
    const render = vm.runInNewContext(source + '\nrenderReply', {
        artifactPreviews: new Map(),
        document: { createElement: node },
        uiText: value => value,
        addInlineLink: () => false,
        katex: { render: (tex, element, options) => formulas.push([tex, options.displayMode, options.trust]) },
        addImageArtifact: (...args) => images.push(args),
        addDiagramArtifact: (...args) => diagrams.push(args),
    });
    const body = node('div');
    render(body, [
        '***Bold italic*** and \\(x^2\\)',
        '',
        '> Quote',
        '> > Nested',
        '',
        '1. First',
        '2. Second',
        '   - Nested item',
        '3. Third',
        '',
        '- [x] Done',
        '- [ ] Pending',
        '',
        '| Left | Center | Right |',
        '| --- | :---: | ---: |',
        '| A | B | 1 |',
        '',
        '![Example](https://example.com/image.png)',
        '',
        '\\[',
        '\\frac{1}{2}',
        '\\]',
        '',
        '```mermaid',
        'flowchart LR',
        '  A --> B',
        '```',
        '',
        '<details>',
        '<summary>More</summary>',
        '',
        'Hidden **content**',
        '',
        '</details>',
        '',
        '<details onclick="run()">',
    ].join('\n'));
    const [paragraph, quote, ordered, tasks, table, display, pre, details, html] = body.children;
    assert.equal(paragraph.children.find(child => child.tag === 'strong').children[0].tag, 'em');
    assert.equal(quote.children[1].tag, 'blockquote');
    assert.equal(ordered.children.length, 3);
    assert.equal(ordered.children[1].children.find(child => child.tag === 'ul').textContent, 'Nested item');
    assert.deepEqual(tasks.children.map(item => item.children[0].checked), [true, false]);
    assert.ok(tasks.children.every(item => item.children[0].disabled));
    const header = table.children[0].children[0].children[0];
    assert.deepEqual(header.children.map(cell => cell.dataset.align), ['left', 'center', 'right']);
    assert.equal(display.className, 'math-source math-block');
    assert.deepEqual(formulas, [['x^2', false, false], ['\\frac{1}{2}', true, false]]);
    assert.equal(pre.tag, 'pre');
    assert.deepEqual(diagrams, [[pre, 'flowchart LR\n  A --> B']]);
    assert.deepEqual(images[0].slice(1), ['Example', 'https://example.com/image.png', true]);
    assert.equal(details.tag, 'details');
    assert.equal(details.children[0].tag, 'summary');
    assert.equal(details.children[1].textContent, 'Hidden content');
    assert.equal(html.textContent, '<details onclick="run()">');
});

test('The bundled renderers produce MathML and SVG for the chat sample', async () => {
    const katex = require('katex');
    const { renderMermaidSVG } = await import('beautiful-mermaid');
    assert.match(katex.renderToString('\\sum_{k=1}^{n} k = \\frac{n(n+1)}{2}',
        { output: 'mathml', displayMode: true, trust: false }), /<mfrac>/);
    const svg = renderMermaidSVG('flowchart LR\n A[Inicio] --> B{\u00bfSe ve el diagrama?}\n B -->|S\u00ed| C[Mermaid renderizado]');
    assert.match(svg, /<svg\b/);
    assert.match(svg, /Mermaid renderizado/);
});
