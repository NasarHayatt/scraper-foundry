#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"
HERE="$(pwd -W)"
"/c/Program Files/Google/Chrome/Application/chrome.exe" --headless=new --disable-gpu --no-pdf-header-footer --print-to-pdf="${HERE}/../scraper-foundry-slides.pdf" "file:///${HERE// /%20}/slides.html"
python render_png.py
