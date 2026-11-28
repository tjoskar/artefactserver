#!/usr/bin/env bash
# Laddar ner de three.js-filer som visaren behöver till web/vendor/three/.
# Användning: scripts/vendor-three.sh 0.187.0
set -euo pipefail
ver="${1:?ange three.js-version, t.ex. 0.187.0}"
dir="$(cd "$(dirname "$0")/.." && pwd)/web/vendor/three"
base="https://cdn.jsdelivr.net/npm/three@${ver}"
mkdir -p "$dir/addons/loaders" "$dir/addons/controls" "$dir/addons/libs" "$dir/addons/utils"
fetch() { curl -fsSL "$base/$1" -o "$dir/$2"; echo "  $2"; }
fetch build/three.module.js three.module.js
fetch build/three.core.js three.core.js
fetch examples/jsm/controls/OrbitControls.js addons/controls/OrbitControls.js
fetch examples/jsm/loaders/STLLoader.js addons/loaders/STLLoader.js
fetch examples/jsm/loaders/3MFLoader.js addons/loaders/3MFLoader.js
fetch examples/jsm/libs/fflate.module.js addons/libs/fflate.module.js
fetch examples/jsm/utils/BufferGeometryUtils.js addons/utils/BufferGeometryUtils.js
echo "$ver" > "$dir/VERSION"
echo "three.js $ver nedladdad till $dir"
