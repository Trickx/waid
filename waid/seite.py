# SPDX-License-Identifier: GPL-3.0-only
"""Einfache Seite für Fehlermeldungen, in den Farben der Session."""
import html

STIL = """
body{max-width:none;padding:0}#menue{position:absolute;width:48px;left:max(12px,env(safe-area-inset-left));top:max(12px,env(safe-area-inset-top))}
main{display:block;max-width:620px;margin:0 auto;padding:76px 20px 60px}h1{font-size:28px;line-height:1.2;margin:0 0 18px}a{color:var(--ak)}
.hinweis{background:var(--fl);border:1px solid var(--ln);border-left:8px solid var(--sl);border-radius:12px;padding:14px 16px;margin:18px 0;color:var(--tx)}
"""


def seite(titel, inhalt):
    return (f'<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" '
            f'content="width=device-width,initial-scale=1"><title>{html.escape(titel)}</title><link rel="icon" href="/logo.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/logo-180.png"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-status-bar-style" content="black"><link rel="manifest" href="/app.webmanifest"><link rel="stylesheet" href="/app.css"><link rel="stylesheet" href="/tablet.css"><script src="/nacht.js"></script>'
            f'<style>{STIL}</style></head><body><div id="menue"></div><script src="/menue.js"></script><main>{inhalt}</main></body></html>')
