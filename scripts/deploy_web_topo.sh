#!/usr/bin/env bash
# deploy-web.yml: só publica se HEAD_SHA (commit do build do APK) ainda é o topo da main.
# Saída: "publish=true|false" em $GITHUB_OUTPUT. Erro ao consultar a main → falha (Actions vermelho).
set -euo pipefail
: "${HEAD_SHA:?HEAD_SHA vazio}" "${REPO:?REPO vazio}" "${GITHUB_OUTPUT:?GITHUB_OUTPUT vazio}"
top=$(gh api "repos/$REPO/commits/main" --jq '.sha')
[[ "$top" =~ ^[0-9a-f]{40}$ ]] || { echo "::error::topo da main inválido: '$top'"; exit 1; }
if [ "$top" = "$HEAD_SHA" ]; then
  echo "publish=true" >> "$GITHUB_OUTPUT"
  echo "Commit $HEAD_SHA é o topo da main: publica."
else
  echo "publish=false" >> "$GITHUB_OUTPUT"
  echo "::notice::Commit $HEAD_SHA não é mais o topo da main ($top): não publica (o build do commit novo publica)."
fi
