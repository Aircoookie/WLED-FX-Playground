#!/bin/bash
# many.sh target program.elf batch.bin...: runs batches in up to 4 emulators at the same time and prints one line per batch
D=$(cd "$(dirname "$0")" && pwd); target=$1; elf=$2; shift 2; tmp=$(mktemp -d "$(dirname "$elf")/many.XXXX"); n=0
for b in "$@"; do
  mkdir "$tmp/$n"; cp "$b" "$tmp/$n/batch.bin"
  ( "$D/run.sh" $target "$elf" "$tmp/$n" 100 > "$tmp/$n/log"; echo "$target $(basename "$b"): $(grep -v -E '^mstatus|^exit 0' "$tmp/$n/log" | tr '\n' ';')" ) &
  n=$((n+1)); [ $((n % 4)) = 0 ] && wait
done; wait; rm -rf "$tmp"
