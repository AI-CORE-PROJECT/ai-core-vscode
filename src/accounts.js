const { execFile, spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { homedir } = require('node:os');

const options = { cwd: homedir(), windowsHide: true };

async function readCodexAccount(executable) {
    const child = spawn(executable, ['app-server', '--listen', 'stdio://'], {
        ...options,
        stdio: ['pipe', 'pipe', 'ignore'],
    });
    const output = createInterface({ input: child.stdout });
    return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => finish(new Error('timeout')), 8000);
        function finish(error, profile) {
            clearTimeout(timeout);
            output.close();
            child.kill();
            if (error) reject(error);
            else resolve(profile);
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
                send({ id: 2, method: 'account/read', params: { refreshToken: false } });
                return;
            }
            const account = message.result?.account;
            finish(null, account ? {
                status: 'connected',
                account: account.email,
                plan: account.planType,
                method: account.type,
            } : { status: 'signedOut' });
        });
        send({
            id: 1,
            method: 'initialize',
            params: { clientInfo: { name: 'ai_core_vscode', title: 'AI-CORE', version: '0.1.0' } },
        });
    });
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

module.exports = { readCodexAccount, readClaudeAccount, readCopilotAccount };
