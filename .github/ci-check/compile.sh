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
