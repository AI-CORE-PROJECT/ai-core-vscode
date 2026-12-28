const { spawnSync } = require('node:child_process');
const { tmpdir } = require('node:os');
const { mkdtempSync, mkdirSync } = require('node:fs');
const { join, resolve } = require('node:path');
const root = mkdtempSync(join(tmpdir(), 'ai-core-qa-'));
const env = { ...process.env, AI_CORE_TEST_DIR: join(root, 'fixture') };
delete env.ELECTRON_RUN_AS_NODE;
mkdirSync(env.AI_CORE_TEST_DIR);
const code = env.VSCODE_EXECUTABLE || (process.platform === 'win32'
    ? join(env.LOCALAPPDATA, 'Programs', 'Microsoft VS Code', 'Code.exe') : 'code');
const result = spawnSync(code, ['--disable-extensions', '--disable-workspace-trust', '--disable-updates',
    '--skip-welcome', '--skip-release-notes', '--user-data-dir=' + join(root, 'user'),
    '--extensions-dir=' + join(root, 'extensions'), '--extensionDevelopmentPath=' + resolve(__dirname, '..'),
    '--extensionTestsPath=' + join(__dirname, 'vscode.js'), env.AI_CORE_TEST_DIR],
    { env, windowsHide: true, timeout: 60000, encoding: 'utf8' });
if (result.error) throw result.error;
if (result.status !== 0 || !result.stdout.includes('AI-CORE integration OK')) {
    console.error(result.stdout, result.stderr);
    process.exitCode = 1;
} else console.log('AI-CORE integration OK');
