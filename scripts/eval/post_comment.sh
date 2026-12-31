#!/usr/bin/env bash
# Cria ou atualiza o comentário único da avaliação no PR (marcador <!-- eval-gemini -->).
# Uso (no workflow): GH_TOKEN, REPO e PR no ambiente; $1 = arquivo com o corpo.
set -euo pipefail
BODY_FILE="$1"
grep -q '<!-- eval-gemini -->' "$BODY_FILE" || { echo "corpo sem o marcador <!-- eval-gemini -->"; exit 1; }
ID=$(gh api "repos/$REPO/issues/$PR/comments" --paginate \
  --jq '.[] | select(.body | contains("<!-- eval-gemini -->")) | .id' | tail -1)
if [ -n "$ID" ]; then
  gh api -X PATCH "repos/$REPO/issues/comments/$ID" -F "body=@$BODY_FILE" > /dev/null
  echo "comentário $ID atualizado"
else
  gh api "repos/$REPO/issues/$PR/comments" -F "body=@$BODY_FILE" > /dev/null
  echo "comentário criado"
fi
