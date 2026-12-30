const { spawn, execFile } = require('node:child_process');
const { win32 } = require('node:path');
const { createInterface } = require('node:readline');

// Stop asynchronously so Windows can return the last phrase before submission.
const script = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Speech
$engine = [System.Speech.Recognition.SpeechRecognitionEngine]::new()
try {
    $engine.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new())
    $engine.SetInputToDefaultAudioDevice()
    if ($env:AI_CORE_MIC) {
        $inputs = (New-Object -ComObject SAPI.SpInprocRecognizer).GetAudioInputs()
        $selected = $null
        for ($i = 0; $i -lt $inputs.Count; $i++) {
            if ($inputs.Item($i).Id -eq $env:AI_CORE_MIC) { $selected = $inputs.Item($i); break }
        }
        if (!$selected) { throw 'Audio input unavailable' }
        # System.Speech exposes only the default device publicly. Bind the
        # selected SAPI token on this engine without changing Windows settings.
        $sapi = $engine.GetType().GetField('_sapiRecognizer', 36).GetValue($engine)
        $sapi.GetType().GetMethod('SetInput', 52).Invoke($sapi, @($selected, $true))
    }
    Register-ObjectEvent $engine SpeechHypothesized -SourceIdentifier partial
    Register-ObjectEvent $engine SpeechRecognitionRejected -SourceIdentifier rejected
    Register-ObjectEvent $engine SpeechRecognized -SourceIdentifier phrase
    Register-ObjectEvent $engine RecognizeCompleted -SourceIdentifier finished
    $reader = [IO.StreamReader]::new([Console]::OpenStandardInput())
    $stop = $reader.ReadLineAsync()
    $engine.RecognizeAsync([System.Speech.Recognition.RecognizeMode]::Multiple)
    while ($true) {
        if ($stop -and $stop.IsCompleted) {
            $stop = $null
            $engine.RecognizeAsyncStop()
        }
        foreach ($eventItem in Get-Event) {
            Remove-Event -EventIdentifier $eventItem.EventIdentifier
            if ($eventItem.SourceIdentifier -in 'partial','phrase') {
                [Console]::WriteLine($eventItem.SourceIdentifier + ' ' + $eventItem.SourceEventArgs.Result.Text)
            } elseif ($eventItem.SourceIdentifier -eq 'rejected') {
                [Console]::WriteLine('rejected')
            } elseif ($eventItem.SourceIdentifier -eq 'finished') {
                if ($eventItem.SourceEventArgs.Error) { throw $eventItem.SourceEventArgs.Error }
                [Console]::WriteLine('finished')
                return
            }
        }
        Start-Sleep -Milliseconds 60
    }
} finally { $engine.Dispose() }
`;

const executable = win32.join(process.env.SystemRoot || 'C:/Windows',
        'System32/WindowsPowerShell/v1.0/powershell.exe');
function devices() {
    const query = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$inputs = (New-Object -ComObject SAPI.SpInprocRecognizer).GetAudioInputs()
$items = @(for ($i = 0; $i -lt $inputs.Count; $i++) {
    $token = $inputs.Item($i)
    @{ id = $token.Id; name = $token.GetDescription() }
})
ConvertTo-Json -InputObject $items -Compress
`;
    return new Promise(resolve => {
        execFile(executable, ['-NoProfile', '-NonInteractive', '-Command', query],
            { windowsHide: true, timeout: 8000 }, (error, output) => {
                if (error) return resolve([]);
                try { resolve(JSON.parse(output)); } catch { resolve([]); }
            });
    });
}

const options = {
    engine: ['Motor de reconocimiento', { whisper: 'Whisper', windows: 'Windows' }],
    language: ['Idioma del dictado', { es: 'Español', auto: 'Automático', en: 'Inglés', fr: 'Francés', de: 'Alemán', it: 'Italiano', pt: 'Portugués', zh: 'Chino' }],
    quality: ['Calidad del dictado', { base: 'Equilibrada', tiny: 'Rápida', small: 'Máxima' }],
};
function preferences(value) {
    return Object.fromEntries(Object.entries(options).map(([key, [, choices]]) => {
        const item = value?.[key];
        return [key, typeof item === 'string' && Object.hasOwn(choices, item) ? item : Object.keys(choices)[0]];
    }));
}

const worker = win32.join(__dirname, 'whisper.py');
const run = require('node:util').promisify(execFile);
async function prepare(root, quality) {
    await require('node:fs/promises').mkdir(root, { recursive: true });
    const settings = { windowsHide: true, timeout: 900000, cwd: root };
    const launcher = win32.join(process.env.SystemRoot, 'py.exe');
    const python = (await run(launcher, ['-3.13', '-I', '-c', 'import sys;print(sys.executable)'], settings)).stdout.trim();
    const lib = win32.join(root, 'lib');
    if (!require('node:fs').existsSync(win32.join(lib, 'soundcard', '__init__.py'))) {
        await run(python, ['-I', '-m', 'pip', 'install', '--only-binary=:all:', '--target', lib,
            '--upgrade', 'faster-whisper==1.2.1', 'soundcard==0.4.6'], settings);
    }
    await run(python, ['-I', worker, root, 'prepare', quality], settings);
    return python;
}

function listen(done, device = '', whisper) {
    const child = whisper ? spawn(whisper.python,
        ['-I', worker, whisper.root, 'listen', whisper.quality, whisper.language],
        { cwd: whisper.root, env: { ...process.env, AI_CORE_MIC: device }, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
        : spawn(executable, ['-NoProfile', '-NonInteractive', '-Command', script],
        { env: { ...process.env, AI_CORE_MIC: device }, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    const lines = createInterface({ input: child.stdout });
    let completed = false;
    lines.on('line', text => {
        if (text === 'finished') {
            completed = true;
            return;
        }
        if (text === 'rejected') return done('rejected');
        const match = /^(partial|phrase) (.+)$/.exec(text);
        if (match) done(match[1], match[2].trim());
    });
    let timeout;
    child.on('error', () => done('error'));
    child.stdin.on('error', () => child.kill());
    child.once('close', () => {
        clearTimeout(timeout);
        done(completed ? 'finished' : 'error');
    });
    return {
        kill: () => child.kill(),
        stop() {
            if (timeout) return;
            child.stdin.end('stop\n');
            timeout = setTimeout(() => child.kill(), whisper ? 60000 : 5000);
        },
    };
}

module.exports = { listen, devices, options, preferences, prepare };
