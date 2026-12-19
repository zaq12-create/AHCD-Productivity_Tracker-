#!/usr/bin/env bash
# Browser checks. Needs a local Postgres (user tester/tester), Playwright with Chromium, and
# `npm install` in this folder once (for the pg driver).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
PLAYWRIGHT_MODULE="${PLAYWRIGHT_MODULE:-$(npm root -g)/playwright}" node "$here/ui_tests.js"
