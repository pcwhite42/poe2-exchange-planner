#!/usr/bin/env python3
"""Set up (or remove) the planner page's "Refresh prices" and "Open folder" buttons.

A page opened from disk isn't allowed to run programs or open folders. So the two buttons are links
of two private kinds, poe2planner-refresh: and poe2planner-folder:, and this script tells Windows
what to do with them, for your Windows user only (under HKEY_CURRENT_USER\\Software\\Classes):

    poe2planner-refresh:  runs tools\\refresh-from-page.cmd (downloads public exchange prices)
    poe2planner-folder:   opens this tool's folder in File Explorer

The registered commands never take anything from the link itself, so a link can only ever do
exactly these two things. Your browser asks before opening either kind of link.

    python -I tools/page_buttons.py install    (or double-click "Set up page buttons.cmd")
    python -I tools/page_buttons.py remove     (or double-click "Remove page buttons.cmd")

If you move this folder, run install again so the links point at the new place.
"""
import os
import sys
import winreg

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WINDIR = os.environ.get('SystemRoot', r'C:\Windows')
CMD = os.path.join(WINDIR, 'System32', 'cmd.exe')
EXPLORER = os.path.join(WINDIR, 'explorer.exe')
REFRESH = os.path.join(ROOT, 'tools', 'refresh-from-page.cmd')

SCHEMES = {
    # cmd /c ""path"" keeps the path whole even if it has spaces in it.
    'poe2planner-refresh': ('POE2 Exchange Planner: refresh prices', f'"{CMD}" /d /c ""{REFRESH}""'),
    'poe2planner-folder': ('POE2 Exchange Planner: open folder', f'"{EXPLORER}" "{ROOT}"'),
}


def install():
    for scheme, (label, command) in SCHEMES.items():
        base = rf'Software\Classes\{scheme}'
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, base) as k:
            winreg.SetValueEx(k, None, 0, winreg.REG_SZ, 'URL:' + label)
            winreg.SetValueEx(k, 'URL Protocol', 0, winreg.REG_SZ, '')
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, base + r'\shell\open\command') as k:
            winreg.SetValueEx(k, None, 0, winreg.REG_SZ, command)
    print('Page buttons set up. In the planner page, "Refresh prices" and "Open folder" now work.')
    print('The first time you click one, your browser asks whether to open it: allow it.')


def remove():
    for scheme in SCHEMES:
        base = rf'Software\Classes\{scheme}'
        for sub in (r'\shell\open\command', r'\shell\open', r'\shell', ''):
            try:
                winreg.DeleteKey(winreg.HKEY_CURRENT_USER, base + sub)
            except FileNotFoundError:
                pass
    print('Page buttons removed. The rest of the planner works as before.')


if __name__ == '__main__':
    what = sys.argv[1] if len(sys.argv) > 1 else ''
    if what == 'install':
        install()
    elif what == 'remove':
        remove()
    else:
        sys.exit('Use: python -I tools/page_buttons.py install | remove')
