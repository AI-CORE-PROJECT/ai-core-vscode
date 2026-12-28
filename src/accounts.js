const { execFile, spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { homedir } = require('node:os');

const options = { cwd: homedir(), windowsHide: true };

async function requestCodexAccount(executable, method, params) {
    const child = spawn(executable, ['app-server', '--listen', 'stdio://'], {
        ...options,
        stdio: ['pipe', 'pipe', 'ignore'],
    });
    const output = createInterface({ input: child.stdout });
    return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => finish(new Error('timeout')), 8000);
        function finish(error, result) {
            clearTimeout(timeout);
            output.close();
            child.kill();
            if (error) reject(error);
            else resolve(result);
        }

        function send(message) {
            child.stdin.write(JSON.stringify(message) + '\n');
        }

        child.on('error', finish);
        child.on('exit', () => finish(new Error('exited')));
        child.stdin.on('error', finish);
        output.on('line', line => {
            let message;
            try {
                message = JSON.parse(line);
            } catch {
                return;
            }
            if (message.id !== 1 && message.id !== 2) return;
            if (message.error) {
                finish(new Error('request failed'));
                return;
            }
            if (message.id === 1) {
                send({ method: 'initialized' });
                send({ id: 2, method, params });
                return;
            }
            finish(null, message.result);
        });
        send({
            id: 1,
            method: 'initialize',
            params: { clientInfo: { name: 'ai_core_vscode', title: 'AI-CORE', version: '0.1.0' } },
        });
    });
}

async function readCodexAccount(executable) {
    const result = await requestCodexAccount(executable, 'account/read', { refreshToken: false });
    const account = result?.account;
    return account ? {
        status: 'connected',
        account: account.email,
        plan: account.planType,
        method: account.type,
    } : { status: 'signedOut' };
}

async function readCodexUsage(executable) {
    const result = await requestCodexAccount(executable, 'account/rateLimits/read');
    const limits = result?.rateLimits;
    return [limits?.primary, limits?.secondary]
        .filter(window => Number.isFinite(window?.usedPercent) && window.usedPercent >= 0)
        .map(({ usedPercent, windowDurationMins, resetsAt }) => ({
            usedPercent,
            windowDurationMins: Number.isSafeInteger(windowDurationMins) && windowDurationMins > 0 ? windowDurationMins : null,
            resetsAt: Number.isSafeInteger(resetsAt) && resetsAt > 0 && resetsAt <= 8640000000000 ? resetsAt : null,
        }));
}

function readClaudeAccount(executable) {
    return new Promise((resolve, reject) => {
        execFile(executable, ['auth', 'status'], {
            ...options,
            timeout: 8000,
            maxBuffer: 65536,
        }, (error, stdout) => {
            if (error && error.code !== 1) {
                reject(error);
                return;
            }
            try {
                const account = JSON.parse(stdout);
                if (typeof account.loggedIn !== 'boolean') throw new Error('invalid status');
                resolve(account.loggedIn ? {
                    status: 'connected',
                    account: account.email,
                    plan: account.subscriptionType,
                    method: account.authMethod,
                } : { status: 'signedOut' });
            } catch (error) {
                reject(error);
            }
        });
    });
}

function readCopilotAccount(executable) {
    return new Promise((resolve, reject) => {
        execFile(executable, ['--version'], { ...options, timeout: 8000, maxBuffer: 65536 }, error => {
            if (error) reject(error);
            else resolve({ status: 'manual' });
        });
    });
}

async function readCopilotUsage(executable) {
    const result = await new Promise((resolve, reject) => {
        const child = spawn(executable, ['--headless', '--stdio', '--no-auto-update'], {
            ...options, stdio: ['pipe', 'pipe', 'ignore'],
        });
        const timeout = setTimeout(() => finish(new Error('timeout')), 8000);
        let buffer = Buffer.alloc(0);
        let settled = false;
        function finish(error, result) {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            child.kill();
            if (error) reject(error);
            else resolve(result);
        }
        child.on('error', finish);
        child.on('exit', () => finish(new Error('exited')));
        child.stdin.on('error', finish);
        child.stdout.on('data', chunk => {
            buffer = Buffer.concat([buffer, chunk]);
            if (buffer.length > 1048576) return finish(new Error('quota response too large'));
            while (buffer.length) {
                const separator = buffer.indexOf('\r\n\r\n');
                if (separator < 0) return;
                const header = buffer.toString('ascii', 0, separator);
                const length = Number(/^Content-Length: *(\d+)\r?$/im.exec(header)?.[1]);
                if (!Number.isSafeInteger(length) || length < 1 || length > 1048576) {
                    return finish(new Error('invalid quota response'));
                }
                const start = separator + 4;
                if (buffer.length < start + length) return;
                let message;
                try {
                    message = JSON.parse(buffer.toString('utf8', start, start + length));
                } catch {
                    return finish(new Error('invalid quota response'));
                }
                buffer = buffer.subarray(start + length);
                if (message?.id === 1) {
                    return finish(message.error ? new Error('quota request failed') : null, message.result);
                }
            }
        });
        const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'account.getQuota', params: {} });
        child.stdin.write('Content-Length: ' + Buffer.byteLength(body) + '\r\n\r\n' + body);
    });
    const labels = new Map([
        ['premium_interactions', 'Interacciones prémium'], ['chat', 'Chat'], ['completions', 'Autocompletado'],
    ]);
    return Object.entries(result?.quotaSnapshots ?? {}).flatMap(([kind, snapshot]) => {
        if (!snapshot) return [];
        const { entitlementRequests, usedRequests, remainingPercentage, resetDate, unlimited, tokenBasedBilling } = snapshot;
        const uncapped = unlimited === true || entitlementRequests === -1;
        const hasCounts = Number.isFinite(usedRequests) && usedRequests >= 0 &&
            (uncapped || (Number.isFinite(entitlementRequests) && entitlementRequests > 0));
        if (!uncapped && !hasCounts && !Number.isFinite(remainingPercentage)) return [];
        const label = kind === 'premium_interactions' && tokenBasedBilling ? 'Créditos de IA' :
            (labels.get(kind) ?? kind);
        return [{
            label,
            unlimited: uncapped,
            usedPercent: hasCounts && !uncapped ? 100 * usedRequests / entitlementRequests :
                Math.min(100, Math.max(0, 100 - remainingPercentage)),
            used: hasCounts ? usedRequests : null,
            limit: hasCounts && !uncapped ? entitlementRequests : null,
            resetsAt: typeof resetDate === 'string' ? Date.parse(resetDate) / 1000 : null,
        }];
    });
}

module.exports = { readCodexAccount, readCodexUsage, readClaudeAccount, readCopilotAccount, readCopilotUsage };
