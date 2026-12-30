#!/bin/bash
# prepare.sh [folder]: makes the folder in which an agent does the security review, default ~/wled-fx-review.
# Contents: prompt, notes, a copy of the prototype and WLED with the prototype's change. Needs git and a connection to GitHub.
# Only the folders named here are copied.
set -e
from=$(cd "$(dirname "$0")/.." && pwd); to=${1:-$HOME/wled-fx-review}
[ -e "$to" ] && { echo "$to exists already. Name another folder: $0 <folder>"; exit 1; }
mkdir -p "$to/prototype" "$to/WLED"; to=$(cd "$to" && pwd)
cp "$from"/security-review/{PROMPT,AUTHOR-NOTES}.md "$to/"
# Optional and not in the repository: the boards that the agent may use, and the test fix for WLED's WebSocket bug
for f in BOARDS.md websocket-lock-test.patch; do [ -e "$from/security-review/$f" ] && cp "$from/security-review/$f" "$to/" || echo "Without security-review/$f"; done
cd "$from"; cp -r device jit tests host sim wfxc prelude patches ide cli ai editor *.md *.mjs package.json platformio_override.ini "$to/prototype/"
cd "$to/WLED"; git init -q
git fetch -q --depth 1 https://github.com/wled/WLED 2621ae49d95aa4aab9d6f7ae43aed2de97a9f029   # https://github.com/wled/WLED/pull/6143
git -c advice.detachedHead=false checkout -q FETCH_HEAD; git apply ../prototype/patches/wled.patch
echo "Ready. Start the agent in $to and give it the text of PROMPT.md"
