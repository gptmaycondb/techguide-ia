#!/usr/bin/env bash
# deploy-web.yml: confere o site exportado antes de publicar. Uso: deploy_web_check.sh <dist> <sha>
set -euo pipefail
dist=$1; sha=$2
fail() { echo "::error::$1"; exit 1; }
[ -f "$dist/index.html" ] || fail "index.html não existe"
grep -q '<meta name="robots" content="noindex, nofollow" />' "$dist/index.html" || fail "index.html sem noindex"
grep -Eq 'src="/techguide-ia/_expo/static/js/web/AppEntry-[0-9a-f]+\.js"' "$dist/index.html" || fail "script fora de /techguide-ia/ (baseUrl)"
grep -q '^Disallow: /$' "$dist/robots.txt" || fail "robots.txt sem Disallow: /"
grep -lq "$sha" "$dist"/_expo/static/js/web/*.js || fail "o commit $sha não está no bundle (Versão · commit do menu)"
grep -lq 'https://manuais-hp.onrender.com' "$dist"/_expo/static/js/web/*.js || fail "bundle sem o backend de produção"
touch "$dist/.nojekyll"
echo "OK: site exportado com noindex, baseUrl /techguide-ia, robots, backend de produção e commit $sha"
