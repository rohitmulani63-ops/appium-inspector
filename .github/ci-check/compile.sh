#!/usr/bin/env bash
# Fork-only check: compiles every generated file on its own error account, then lists the broken ones.
set -uo pipefail
src=$1 libs=$2
java -version 2>&1 | head -1
mkdir -p "$RUNNER_TEMP/classes"
find "$src" -name '*.java' | sort > "$RUNNER_TEMP/files.txt"
total=$(wc -l < "$RUNNER_TEMP/files.txt")
echo "generated files: $total"
if [ "$total" -lt 100 ]; then echo 'too few files, the generator step is broken'; exit 2; fi
jh=$(dirname "$(dirname "$(readlink -f "$(command -v javac)")")")
jimage="$jh/bin/jimage"
"$jimage" extract --dir "$RUNNER_TEMP/jdk/classes" --include 'regex:/java.base/java/(util|net|lang|time)/[^/]*' "$jh/lib/modules"
(cd "$RUNNER_TEMP/jdk/classes/java.base" && zip -qr "$RUNNER_TEMP/jdk.zip" java)
echo '--- wildcard imports, and class names that exist in more than one of those packages (java.lang included)'
for f in j4 j5; do
  grep -rhoE '^import [a-z_.]+\.\*;' "$src/$f" | sort -u | sed -E 's/^import (.*)\.\*;/\1/' > "$RUNNER_TEMP/$f.pkgs"
  echo "$f: $(tr '\n' ' ' < "$RUNNER_TEMP/$f.pkgs")"
  { cat "$RUNNER_TEMP/$f.pkgs"; echo java.lang; } | while read -r p; do
    d=${p//./\/}
    { for j in "$libs"/*.jar; do unzip -Z1 "$j"; done; unzip -Z1 "$RUNNER_TEMP/jdk.zip"; } 2> /dev/null | grep -E "^(classes/)?$d/[A-Z][A-Za-z0-9_]*\.class$" | grep -v '\$' | sed -E 's#.*/([^/]+)\.class#\1#' | sort -u > "$RUNNER_TEMP/names.txt"
    echo "  $p: $(wc -l < "$RUNNER_TEMP/names.txt") classes" >&2
    cat "$RUNNER_TEMP/names.txt"
  done | sort | uniq -d | sed 's/^/  in two packages: /'
done
# should-stop.ifError=FLOW keeps reporting later errors (missing return) next to type errors
javac -proc:none -XDshould-stop.ifError=FLOW -Xmaxerrs 5000 -cp "$libs/*" -d "$RUNNER_TEMP/classes" @"$RUNNER_TEMP/files.txt" 2> "$RUNNER_TEMP/javac.txt"
status=$?
grep -E '\.java:[0-9]+: error' "$RUNNER_TEMP/javac.txt" | sed -E 's#.*/([A-Za-z0-9_]+)\.java:[0-9]+: error: #\1 | #' | sort | uniq -c > "$RUNNER_TEMP/errors.txt"
bad=$(awk -F'|' '{print $1}' "$RUNNER_TEMP/errors.txt" | awk '{print $2}' | sort -u | wc -l)
echo "files with errors: $bad of $total"
echo '--- errors per kind (platform and JUnit version cut off)'
sed -E 's/^ *[0-9]+ (Android|iOS)_j[45]_//' "$RUNNER_TEMP/errors.txt" | sort | uniq -c
echo '--- first errors in full'
head -80 "$RUNNER_TEMP/javac.txt"
exit "$status"
