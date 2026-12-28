function initChatFind() {
    const panel = get('chat-find');
    const field = get('chat-find-input');
    const previous = get('chat-find-prev');
    const next = get('chat-find-next');
    let matches = [];
    let index = 0;
    let thread;

    function paint(reveal = false) {
        const highlights = new Highlight();
        for (const range of matches) highlights.add(range);
        CSS.highlights.set('chat-match', highlights);
        const current = matches[index];
        CSS.highlights.set('chat-current-match', current ? new Highlight(current) : new Highlight());
        get('chat-find-count').textContent = current ? (index + 1) + '/' + matches.length :
            field.value.trim() ? uiText('0 resultados') : '';
        previous.disabled = next.disabled = !matches.length;
        if (!reveal || !current) return;
        const element = current.startContainer.parentElement;
        for (let ancestor = element; ancestor && ancestor !== transcript; ancestor = ancestor.parentElement) {
            if (ancestor instanceof HTMLDetailsElement && !ancestor.closest('.turn-activity')) ancestor.open = true;
        }
        element.scrollIntoView({ block: 'center', inline: 'nearest' });
    }

    function scan(reveal = false) {
        const query = field.value.trim();
        const old = matches[index];
        matches = [];
        if (query) {
            const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
            const walker = document.createTreeWalker(transcript, NodeFilter.SHOW_TEXT);
            while (walker.nextNode()) {
                const node = walker.currentNode;
                if (node.parentElement.closest('button, .visually-hidden, [hidden]')) continue;
                const parent = node.parentElement;
                if (parent.closest('.turn-activity') && !parent.checkVisibility()) continue;
                for (const match of node.data.matchAll(pattern)) {
                    const range = document.createRange();
                    range.setStart(node, match.index);
                    range.setEnd(node, match.index + match[0].length);
                    matches.push(range);
                }
            }
        }
        const retained = old && matches.findIndex(range => range.startContainer === old.startContainer &&
            range.startOffset === old.startOffset);
        index = retained >= 0 ? retained : Math.min(index, Math.max(0, matches.length - 1));
        paint(reveal);
    }

    function close(restoreFocus = false) {
        observer.disconnect();
        panel.hidden = true;
        CSS.highlights.delete('chat-match');
        CSS.highlights.delete('chat-current-match');
        matches = [];
        if (restoreFocus) input.focus({ preventScroll: true });
    }
    const observer = new MutationObserver(() => {
        if (thread !== conversation) close();
        else scan();
    });

    get('find-chat').onclick = () => {
        get('chat-actions').open = false;
        if (thread !== conversation) field.value = '';
        thread = conversation;
        panel.hidden = false;
        observer.observe(transcript, { childList: true, subtree: true, characterData: true });
        scan(true);
        field.focus();
        field.select();
    };
    field.oninput = () => { matches = []; index = 0; scan(true); };
    document.addEventListener('interface-language', () => {
        if (!panel.hidden) scan();
    });
    const move = offset => {
        if (!matches.length) return;
        index = (index + offset + matches.length) % matches.length;
        paint(true);
    };
    previous.onclick = () => move(-1);
    next.onclick = () => move(1);
    get('chat-find-close').onclick = () => close(true);
    panel.onkeydown = event => {
        if (event.isComposing) return;
        if (event.key === 'Escape') { event.preventDefault(); close(true); }
        if (event.key === 'Enter' && event.target === field) {
            event.preventDefault();
            move(event.shiftKey ? -1 : 1);
        }
    };
}
