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
    assert.equal(body.children[4].title, 'x^2');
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

test('Git mentions in prose render Lucide icons while inline code stays literal', () => {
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
    assert.equal(paragraph.children[1].children[0].children[0].tag, 'lucide-git-branch');
    assert.equal(paragraph.children.find(child => child.className === 'prose-icon').children[0].tag, 'lucide-book');
    assert.equal(paragraph.children.find(child => child.tag === 'code').textContent, 'git branch');
});
