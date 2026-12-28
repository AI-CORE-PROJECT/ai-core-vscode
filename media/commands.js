function initCommands() {
    const menu = get('command-menu');
    let catalog;
    let active = -1;
    let options = [];
    let current;

    function token() {
        const caret = input.selectionStart;
        if (input.readOnly || input.selectionEnd !== caret || document.activeElement !== input) return;
        const match = input.value.slice(0, caret).match(/(?:^|\s)(\/[\p{L}\p{N}_.-]*)$/u);
        if (!match) return;
        const start = caret - match[1].length;
        const word = input.value.slice(start).match(/^\S+/)[0];
        if (!/^\/[\p{L}\p{N}_.-]*$/u.test(word)) return;
        return { start, end: start + word.length, query: word.slice(1).toLowerCase() };
    }

    function close() {
        current = undefined;
        options = [];
        active = -1;
        input.removeAttribute('aria-activedescendant');
        if (menu.matches(':popover-open')) menu.hidePopover();
    }

    function highlight(index) {
        options[active]?.node.setAttribute('aria-selected', 'false');
        active = index;
        const node = options[index].node;
        node.setAttribute('aria-selected', 'true');
        input.setAttribute('aria-activedescendant', node.id);
        node.scrollIntoView({ block: 'nearest' });
    }

    function choose(index) {
        const range = token();
        if (!range || !options[index]) return close();
        const { tool } = options[index];
        const duplicate = catalog.some(other => other !== tool && other.command === tool.command);
        const qualifier = duplicate ? ' (' + (tool.kind === 'agent' ? 'agente' : 'skill') +
            (tool.personal ? ' personal' : ' AI-CORE') + ' @' + tool.name + ')' : '';
        const text = tool.command + qualifier;
        const space = input.value[range.end] === ' ';
        if (input.value.length - (range.end - range.start) + text.length + Number(!space) > input.maxLength) return;
        close();
        input.setRangeText(text + ' ', range.start, range.end + Number(space), 'end');
        input.dispatchEvent(new Event('input', { bubbles: true }));
    }

    function render(force = false) {
        const range = token();
        if (!range) return close();
        if (!force && current?.start === range.start && current.query === range.query) return;
        current = range;
        menu.replaceChildren();
        active = -1;
        options = [];
        input.removeAttribute('aria-activedescendant');
        const rank = tool => {
            const command = tool.command.slice(1).toLowerCase();
            if (command === range.query) return 0;
            if (command.startsWith(range.query)) return 1;
            return 2;
        };
        const matches = (catalog ?? []).filter(tool =>
            tool.command.slice(1).toLowerCase().includes(range.query) || tool.name.toLowerCase().includes(range.query))
            .sort((a, b) => rank(a) - rank(b));
        for (const personal of [false, true]) {
            const tools = matches.filter(tool => tool.personal === personal);
            if (!tools.length) continue;
            const group = document.createElement('div');
            group.setAttribute('role', 'group');
            const heading = document.createElement('div');
            heading.className = 'command-heading';
            const title = personal ? uiText('Tus herramientas') : uiText('Herramientas AI-CORE');
            const symbol = personal ? icon('profile') : document.createElement('img');
            if (!personal) {
                symbol.src = menu.dataset.logo;
                symbol.alt = '';
            }
            heading.append(symbol, title);
            group.setAttribute('aria-label', title);
            group.append(heading);
            for (const tool of tools) {
                const index = options.length;
                const node = document.createElement('div');
                node.id = 'command-option-' + index;
                node.className = 'command-option';
                node.setAttribute('role', 'option');
                const kind = tool.kind === 'agent' ? uiText('Agente') : uiText('Skill');
                node.setAttribute('aria-label', [tool.command, kind, tool.name, tool.description].join(', '));
                const command = document.createElement('strong');
                command.textContent = tool.command;
                const source = document.createElement('span');
                source.className = 'command-source';
                source.append(icon(tool.kind === 'agent' ? 'profile' : 'lucide-wrench'),
                    tool.command.slice(1) === tool.name ? kind : '@' + tool.name);
                node.append(command, source);
                if (tool.description) {
                    const description = document.createElement('span');
                    description.className = 'command-description';
                    description.textContent = tool.description;
                    node.append(description);
                }
                node.dataset.tooltip = kind + ' · @' + tool.name + '\n' + tool.description;
                node.addEventListener('click', () => choose(index));
                options.push({ node, tool });
                group.append(node);
            }
            menu.append(group);
        }
        if (!options.length) {
            const status = document.createElement('div');
            status.className = 'command-heading';
            status.setAttribute('role', 'status');
            status.textContent = !catalog ? uiText('Cargando herramientas…') : uiText('Sin coincidencias');
            menu.append(status);
        }
        if (!menu.matches(':popover-open')) menu.showPopover();
        menu.scrollTop = 0;
        if (options.length) highlight(0);
    }

    window.addEventListener('message', ({ data }) => {
        if (data.type !== 'tool-catalog') return;
        catalog = data.tools;
        if (current) render(true);
    });
    vscode.postMessage({ type: 'tool-catalog' });
    menu.addEventListener('mousedown', event => event.preventDefault());
    input.addEventListener('blur', close);
    input.addEventListener('input', () => render());
    input.addEventListener('selectionchange', () => { if (current) render(); });
    document.addEventListener('interface-language', () => { if (current) render(true); });
    input.addEventListener('keydown', event => {
        if (!current || event.isComposing || event.keyCode === 229 || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.key === 'Escape') close();
        else if (event.key === 'Enter' && !catalog) event.preventDefault();
        else if (!options.length) return;
        else if (event.key === 'ArrowDown') highlight((active + 1) % options.length);
        else if (event.key === 'ArrowUp') highlight((active + options.length - 1) % options.length);
        else if (event.key === 'Enter' || event.key === 'Tab') choose(active);
        else return;
        event.preventDefault();
        event.stopImmediatePropagation();
    });
}
