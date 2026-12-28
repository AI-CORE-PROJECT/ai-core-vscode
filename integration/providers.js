// Read-only smoke checks. No prompt, user content or account identifiers are logged.
const { readCodexAccount, readClaudeAccount, readCopilotAccount } = require('../src/accounts');
const { ClaudeChat, CopilotChat } = require('../src/provider-chat');
const { CodexChat } = require('../src/codex-chat');
const { mkdtemp } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
async function run() {
    const dir = await mkdtemp(join(tmpdir(), 'ai-core-provider-'));
    for (const [name, read] of Object.entries({ codex: readCodexAccount, claude: readClaudeAccount, copilot: readCopilotAccount })) {
        const exe = process.env['AI_CORE_' + name.toUpperCase()] || name;
        try {
            const account = await read(exe);
            console.log(name, account.status);
            if (name === 'claude' || (name === 'copilot' && account.status === 'connected')) {
                const client = name === 'claude' ? new ClaudeChat(exe, () => {}, () => false, dir) :
                    new CopilotChat(exe, dir, () => {}, () => undefined);
                try {
                    const models = await client.listModels();
                    console.log(name, 'model options:', models.length);
                } finally { client.dispose(); }
            }
            if (name === 'codex' && account.status === 'connected') {
                const client = new CodexChat(exe, dir, () => {}, () => false);
                try {
                    const models = await client.listModels();
                    if (!models.length) throw new Error('Empty model list');
                    console.log('Codex models:', models.length);
                    const thread = await client.startThread(dir);
                    if (!thread) throw new Error('No ephemeral thread');
                    console.log('Codex ephemeral thread OK');
                } finally { client.dispose(); }
            }
        } catch (error) {
            if (error.code === 'ENOENT') console.log(name, 'not installed');
            else { console.error(name, 'connection failed'); process.exitCode = 1; }
        }
    }
}
run();
