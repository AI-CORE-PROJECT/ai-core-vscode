const { lookup } = require('node:dns');
const { get } = require('node:https');
const { BlockList, isIP } = require('node:net');

const reserved = new BlockList();
for (const [address, bits] of [
    ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
    ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
    ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
    ['203.0.113.0', 24], ['224.0.0.0', 3],
]) reserved.addSubnet(address, bits);

function previewUrl(target, base) {
    if (typeof target !== 'string' || !target || target.length > 4096) return;
    let url;
    try { url = new URL(target, base); } catch { return; }
    if (url.protocol !== 'https:' || url.port || url.username || url.password ||
        !url.hostname.includes('.') || isIP(url.hostname)) return;
    url.hash = '';
    url.search = '';
    return url;
}

function publicLookup(host, options, callback) {
    lookup(host, { family: 4 }, (error, address) => {
        if (error || reserved.check(address)) callback(error || new Error('Public address required'));
        else if (options.all) callback(null, [{ address, family: 4 }]);
        else callback(null, address, 4);
    });
}

const htmlTypes = new Set(['text/html', 'application/xhtml+xml']);
const imageTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

function requestPreview(url, types, maxBytes, signal, redirects = 3) {
    return new Promise((resolve, reject) => {
        const request = get(url, { agent: false, lookup: publicLookup, signal, headers: {
            Accept: [...types].join(', '),
            'User-Agent': 'AI-CORE Link Preview',
        } }, response => {
            response.on('error', reject);
            const next = redirects && response.statusCode >= 300 && response.statusCode < 400 &&
                previewUrl(response.headers.location, url);
            if (next) {
                response.destroy();
                resolve(requestPreview(next, types, maxBytes, signal, redirects - 1));
                return;
            }
            const type = response.headers['content-type']?.split(';')[0].trim().toLowerCase();
            if (response.statusCode !== 200 || !types.has(type)) {
                response.destroy();
                resolve();
                return;
            }
            const chunks = [];
            let size = 0;
            response.on('data', chunk => {
                const remaining = maxBytes - size;
                chunks.push(chunk.subarray(0, remaining));
                size += Math.min(chunk.length, remaining);
                if (size === maxBytes) {
                    resolve(types === htmlTypes ? { url, type, body: Buffer.concat(chunks) } : undefined);
                    response.destroy();
                }
            });
            response.on('end', () => resolve({ url, type, body: Buffer.concat(chunks) }));
        });
        request.on('error', reject);
    });
}

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function previewText(text, limit) {
    return text?.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (entity, value) => {
        if (value[0] !== '#') return entities[value.toLowerCase()] ?? entity;
        const code = /^#x/i.test(value) ? parseInt(value.slice(2), 16) : Number(value.slice(1));
        return code <= 0x10ffff ? String.fromCodePoint(code) : entity;
    }).replace(/\s+/g, ' ').trim().slice(0, limit);
}

function pageMetadata(html) {
    const head = html.split(/<\/head\s*>|<body\b/i, 1)[0].replace(/<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '');
    const meta = new Map();
    for (const [, attributes] of head.matchAll(/<meta\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi)) {
        const values = new Map();
        for (const [, name, double, single, plain] of attributes.matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>\x60]+)))?/g)) {
            values.set(name.toLowerCase(), double ?? single ?? plain);
        }
        const key = (values.get('property') || values.get('name'))?.toLowerCase();
        if (key && !meta.has(key)) meta.set(key, values.get('content'));
    }
    return {
        title: previewText(meta.get('og:title') || meta.get('twitter:title') ||
            /<title\b[^>]*>([^<]*)<\/title\s*>/i.exec(head)?.[1], 200),
        description: previewText(meta.get('og:description') || meta.get('twitter:description') ||
            meta.get('description'), 360),
        image: previewText(meta.get('og:image:secure_url') || meta.get('og:image') ||
            meta.get('twitter:image'), 4096),
    };
}

async function linkPreview(target) {
    const url = previewUrl(target);
    if (!url) return;
    const signal = AbortSignal.timeout(4500);
    const page = await requestPreview(url, htmlTypes, 256 * 1024, signal);
    if (!page) return;
    const { title, description, image } = pageMetadata(page.body.toString('utf8'));
    const imageUrl = previewUrl(image, page.url);
    const thumbnail = imageUrl && await requestPreview(imageUrl, imageTypes, 1024 * 1024, signal).catch(() => undefined);
    return { title, description, image: thumbnail &&
        'data:' + thumbnail.type + ';base64,' + thumbnail.body.toString('base64') };
}

async function remoteImagePreview(target) {
    const url = previewUrl(target);
    if (!url) return;
    const image = await requestPreview(url, imageTypes, 2 * 1024 * 1024, AbortSignal.timeout(4500));
    if (image?.body.length) return 'data:' + image.type + ';base64,' + image.body.toString('base64');
}

module.exports = { linkPreview, remoteImagePreview };
