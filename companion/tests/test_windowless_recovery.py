"""Exercise the actual GUI Python -> PowerShell launch on Windows."""

import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


@unittest.skipUnless(os.name == 'nt', 'Windows process creation regression')
class WindowlessRecoveryTest(unittest.TestCase):
    def test_no_console_and_preserves_arguments_output_and_exit_status(self):
        launcher = Path(__file__).resolve().parents[1] / 'recover_hidden.pyw'
        pythonw = Path(sys.executable).with_name('pythonw.exe')
        with tempfile.TemporaryDirectory(prefix='hermes recovery ') as temporary:
            root = Path(temporary)
            shutil.copy2(launcher, root / launcher.name)
            # A probe replaces recovery only inside this isolated directory.
            (root / 'recover.ps1').write_text(r'''
param([string]$StateDirectory, [string]$TunnelHost)
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class ConsoleProbe { [DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow(); }'
@{ console = [ConsoleProbe]::GetConsoleWindow().ToInt64(); state = $StateDirectory; hostName = $TunnelHost } | ConvertTo-Json -Compress
[Console]::Error.WriteLine('probe stderr')
exit 7
''', encoding='utf-8')
            state = root / 'state with spaces'
            result = subprocess.run(
                [str(pythonw), str(root / launcher.name), '-StateDirectory', str(state),
                 '-TunnelHost', 'probe@example.invalid'], timeout=30,
                creationflags=subprocess.CREATE_NO_WINDOW)
            self.assertEqual(result.returncode, 7)
            log = (state / 'recovery.log').read_text(encoding='utf-8-sig')
            row = next(json.loads(line) for line in log.splitlines() if line.startswith('{'))
            self.assertEqual(row['console'], 0, 'Recovery must have no console, even a hidden one')
            self.assertEqual(row['state'], str(state))
            self.assertEqual(row['hostName'], 'probe@example.invalid')
            self.assertIn('probe stderr', log)


if __name__ == '__main__':
    unittest.main()
