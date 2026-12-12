"""Scheduled-task entry point: pythonw never creates a console window.

Forward the existing recover.ps1 arguments unchanged. CREATE_NO_WINDOW also
prevents PowerShell from allocating a console before it can apply WindowStyle.
"""

import argparse
from datetime import datetime
import os
from pathlib import Path
import subprocess
import sys


def main(arguments):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('-StateDirectory', required=True, type=Path)
    options, _ = parser.parse_known_args(arguments)
    state = options.StateDirectory.resolve()
    state.mkdir(parents=True, exist_ok=True)
    log_path = state / 'recovery.log'
    # Keep diagnostics bounded; Task Scheduler uses IgnoreNew for this task.
    if log_path.exists() and log_path.stat().st_size > 1024 * 1024:
        log_path.replace(state / 'recovery.previous.log')
    powershell = Path(os.environ['SystemRoot']) / 'System32/WindowsPowerShell/v1.0/powershell.exe'
    script = Path(__file__).resolve().with_name('recover.ps1')
    command = [str(powershell), '-NoProfile', '-NonInteractive', '-WindowStyle',
               'Hidden', '-ExecutionPolicy', 'Bypass', '-File', str(script), *arguments]
    with log_path.open('ab', buffering=0) as log:
        log.write(f'\n{datetime.now().astimezone().isoformat(timespec="seconds")} recovery check\n'.encode())
        try:
            result = subprocess.run(command, cwd=script.parent, stdin=subprocess.DEVNULL,
                                    stdout=log, stderr=log,
                                    creationflags=subprocess.CREATE_NO_WINDOW)
        except OSError as error:
            log.write(f'Recovery could not start: {type(error).__name__}\n'.encode())
            return 1
        log.write(f'Recovery exit: {result.returncode}\n'.encode())
        return result.returncode


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
