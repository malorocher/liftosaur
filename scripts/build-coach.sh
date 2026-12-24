#!/bin/bash
# Bundles the coach server (server/coach) with the reference files it reads into build/coach.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$ROOT/build/coach"
cd "$ROOT"

npm run ensure:localdomain
npm run build:markdown

rm -rf "$OUT"
mkdir -p "$OUT/app" "$OUT/programs"
cp -R llms "$OUT/llms"
cp -R programs/builtin "$OUT/programs/builtin"

npx esbuild server/coach/main.ts \
  --bundle --platform=node --target=node20 --loader:.js=jsx \
  --alias:react-native=react-native-web \
  --alias:react-native-haptic-feedback=./empty-module.js \
  --define:__API_HOST__='""' --define:__HOST__='""' --define:__ENV__='"production"' \
  --define:__COMMIT_HASH__='""' --define:__FULL_COMMIT_HASH__='""' \
  --log-level=error --outfile="$OUT/app/main.js"
