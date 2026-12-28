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
            child.stdin.destroy();
            child.stdout.destroy();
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
            params: { clientInfo: { name: 'ai_core_vscode', title: 'AI-CORE', version: require('../package.json').version } },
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
    const limits = result?.rateLimitsByLimitId?.codex ?? result?.rateLimits;
    return { windows: codexQuotaWindows(limits), recurringAllowed: result?.ordinaryUsageAllowed };
}

function codexQuotaWindows(limits) {
    const windows = [limits?.primary, limits?.secondary].flatMap((window, index) => {
        if (!Number.isFinite(window?.usedPercent) || window.usedPercent < 0) return [];
        const { usedPercent, windowDurationMins, resetsAt } = window;
        const duration = Number.isSafeInteger(windowDurationMins) && windowDurationMins > 0 ? windowDurationMins : null;
        return [{
            kind: (duration === null ? index === 0 : duration <= 1440) ? 'short' : 'long',
            usedPercent, windowDurationMins: duration,
            resetsAt: Number.isSafeInteger(resetsAt) && resetsAt > 0 && resetsAt <= 8640000000000 ? resetsAt : null,
        }];
    });
    const credits = limits?.credits;
    if (credits && typeof credits.hasCredits === 'boolean') windows.push({
        kind: 'extra', unlimited: credits.unlimited === true, available: credits.hasCredits,
        balance: typeof credits.balance === 'string' && /^\d+(?:\.\d+)?$/.test(credits.balance) ? Number(credits.balance) : null,
        resetKind: 'cap',
    });
    return windows;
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

function copilotProfile(result) {
    if (typeof result?.isAuthenticated !== 'boolean') return { status: 'manual' };
    if (!result.isAuthenticated) return { status: 'signedOut' };
    const account = typeof result.login === 'string' && /^[a-z0-9_-]{1,100}$/i.test(result.login)
        ? result.login : undefined;
    return { status: 'connected', account };
}

async function readCopilotAccount(executable) {
    try {
        return copilotProfile(await requestCopilot(executable, 'auth.getStatus'));
    } catch (error) {
        if (error.code === 'ENOENT') throw error;
    }
    return new Promise((resolve, reject) => {
        execFile(executable, ['--version'], { ...options, timeout: 8000, maxBuffer: 65536 }, error => {
            if (error) reject(error);
            else resolve({ status: 'manual' });
        });
    });
}

function requestCopilot(executable, method) {
    return new Promise((resolve, reject) => {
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
        const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: {} });
        child.stdin.write('Content-Length: ' + Buffer.byteLength(body) + '\r\n\r\n' + body);
    });
}

async function readCopilotUsage(executable) {
    const result = await requestCopilot(executable, 'account.getQuota');
    const snapshots = result?.quotaSnapshots;
    const premium = snapshots?.premium_interactions;
    const category = premium ? 'premium_interactions' : 'chat';
    const snapshot = snapshots?.[category];
    if (!snapshot) return { windows: [] };
    const { entitlementRequests, usedRequests, remainingPercentage, resetDate, unlimited, tokenBasedBilling } = snapshot;
    const uncapped = unlimited === true || entitlementRequests === -1;
    const hasCounts = Number.isFinite(usedRequests) && usedRequests >= 0 &&
        (uncapped || (Number.isFinite(entitlementRequests) && entitlementRequests > 0));
    if (!uncapped && !hasCounts && !Number.isFinite(remainingPercentage)) return { windows: [] };
    return { windows: [{
        kind: 'long',
        label: category === 'chat' ? 'Chat' : tokenBasedBilling ? 'Cr\u00e9ditos de IA' : 'Interacciones pr\u00e9mium',
        unit: tokenBasedBilling === true ? 'credits' : undefined,
        unlimited: uncapped,
        usedPercent: uncapped ? null : hasCounts ? 100 * usedRequests / entitlementRequests : 100 - remainingPercentage,
        used: hasCounts ? usedRequests : null,
        limit: hasCounts && !uncapped ? entitlementRequests : null,
        resetsAt: typeof resetDate === 'string' ? Date.parse(resetDate) / 1000 : null,
    }] };
}

module.exports = { copilotProfile, codexQuotaWindows, readCodexAccount, readCodexUsage, readClaudeAccount, readCopilotAccount, readCopilotUsage };
