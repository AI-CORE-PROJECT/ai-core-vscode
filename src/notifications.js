const { uiText } = require('../media/language');

function turnNotification(mode, event, focused) {
    if (event.type !== 'turn.completed' || !['ok', 'warn'].includes(event.status) ||
        event.unfinished || event.outcome === 'Cancelado') return;
    const warning = event.status === 'warn';
    if (mode !== 'always' && !(mode === 'background' && !focused) && !(mode === 'important' && warning)) return;
    const ms = Number.isFinite(event.duration_ms) ? Math.max(0, event.duration_ms) : 0;
    const label = event.outcome === 'Error' ? 'El turno terminó con un error' :
        warning ? 'Completado con avisos' : 'Turno completado';
    const parts = [uiText(label)];
    const seconds = Math.round(ms / 1000);
    parts.push(seconds < 1 ? '< 1 s' : seconds < 60 ? seconds + ' s' :
        Math.floor(seconds / 60) + ' min' + (seconds % 60 ? ' ' + seconds % 60 + ' s' : ''));
    const files = event.files_changed;
    if (Number.isSafeInteger(files) && files > 0) parts.push(files + ' ' + uiText(files === 1 ? 'archivo modificado' : 'archivos modificados'));
    const tests = event.tests_summary;
    if (Number.isSafeInteger(tests?.passed) && tests.passed > 0 && tests.failed === 0) {
        parts.push(tests.passed + ' ' + uiText(tests.passed === 1 ? 'prueba superada' : 'pruebas superadas'));
    }
    return { text: parts.join(' · '), warning, action: uiText('Ver resultado') };
}

// Keep all notification text outside the script and XML markup.
const toastScript = `
$ErrorActionPreference = 'Stop'
$null = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType=WindowsRuntime]
$null = [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType=WindowsRuntime]
$notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('Microsoft.VisualStudioCode')
if ($notifier.Setting -ne 'Enabled') { exit 1 }
$xml = [Windows.Data.Xml.Dom.XmlDocument]::new()
$xml.LoadXml('<toast activationType="protocol"><visual><binding template="ToastGeneric"><text/><text/></binding></visual></toast>')
$xml.DocumentElement.SetAttribute('launch', $env:AI_CORE_TOAST_URI)
$lines = $xml.GetElementsByTagName('text')
$lines.Item(0).InnerText = $env:AI_CORE_TOAST_TITLE
$lines.Item(1).InnerText = $env:AI_CORE_TOAST_BODY
$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)
$notifier.Show($toast)
`;

function showWindowsToast(provider, text, uri, run = require('node:child_process').execFile) {
    const executable = require('node:path').win32.join(process.env.SystemRoot || 'C:/Windows',
        'System32/WindowsPowerShell/v1.0/powershell.exe');
    return new Promise(resolve => {
        run(executable, ['-NoProfile', '-NonInteractive', '-Command', toastScript], {
            windowsHide: true, timeout: 8000,
            env: { ...process.env, AI_CORE_TOAST_TITLE: 'AI-CORE · ' + provider, AI_CORE_TOAST_BODY: text, AI_CORE_TOAST_URI: uri },
        // A timeout may happen after Show succeeds. Avoid a second banner in that case.
        }, error => resolve(!error || !!error.killed));
    });
}

module.exports = { turnNotification, showWindowsToast };
