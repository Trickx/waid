# SPDX-License-Identifier: GPL-3.0-only
"""Gemeinsames Gerüst der einfachen Seiten."""
import html

STIL = """
:root{color-scheme:dark}*{box-sizing:border-box}
body{margin:0;background:#120b0b;color:#f0d9d4;font:17px/1.5 system-ui,sans-serif}
main{max-width:620px;margin:0 auto;padding:28px 20px 60px}
h1{font-size:28px;line-height:1.2;margin:0 0 18px;overflow-wrap:anywhere}h2{font-size:18px;margin:30px 0 8px}
dl{display:grid;grid-template-columns:auto 1fr;gap:4px 18px;margin:0}dt{color:#b99790}dd{margin:0;font-variant-numeric:tabular-nums}
label{display:flex;gap:12px;padding:12px 0;border-bottom:1px solid #3a2523;align-items:flex-start;cursor:pointer}
input{accent-color:#e0604a;width:20px;height:20px;margin:3px 0 0;flex:none}
small{color:#b99790;display:block;font-size:15px}
button{margin-top:22px;width:100%;min-height:52px;border:0;border-radius:10px;background:#d4513b;color:#fff;font:600 18px system-ui;cursor:pointer}
button:focus-visible,input:focus-visible,a:focus-visible{outline:3px solid #ffb4a3;outline-offset:2px}
.gross{font-size:34px;font-weight:600;line-height:1.2;font-variant-numeric:tabular-nums}
.hinweis{background:#2b1816;border-radius:10px;padding:14px 16px;margin:18px 0}a{color:#ff9c86}
code{font-size:14px;overflow-wrap:anywhere}
"""


def seite(titel, inhalt):
    return (f'<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" '
            f'content="width=device-width,initial-scale=1"><title>{html.escape(titel)}</title>'
            f"<style>{STIL}</style></head><body><main>{inhalt}</main></body></html>")
