#!/usr/bin/env bash
# Fork-only check: compiles all generated C# files and lists the broken ones.
# The compiler hides type errors while any file has a syntax error, so broken files are
# taken out and the rest is compiled again until nothing is left to report.
set -uo pipefail
src=$1 client=$2
proj="$RUNNER_TEMP/proj"
mkdir -p "$proj"
cp "$src"/*.cs "$proj/"
total=$(ls "$proj"/*.cs | wc -l)
echo "generated files: $total"
if [ "$total" -ne 287 ]; then echo 'wrong number of files, the generator step is broken'; exit 2; fi
cat > "$proj/check.csproj" <<XML
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net8.0</TargetFramework>
    <ImplicitUsings>disable</ImplicitUsings>
    <Nullable>disable</Nullable>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Appium.WebDriver" Version="[$client]" />
    <PackageReference Include="NUnit" Version="[4.3.2]" />
  </ItemGroup>
</Project>
XML
dotnet --version
dotnet restore "$proj" --verbosity quiet || { echo 'RESTORE FAILED'; exit 2; }
: > "$RUNNER_TEMP/errors.txt"
for round in 1 2 3 4 5; do
  dotnet build "$proj" --no-restore --verbosity quiet -nologo -clp:NoSummary > "$RUNNER_TEMP/build.txt" 2>&1
  status=$?
  grep -oE '[A-Za-z0-9_]+\.cs\([0-9]+,[0-9]+\): error CS[0-9]+: .*' "$RUNNER_TEMP/build.txt" | sed -E 's/ \[.*csproj.*\]$//' | sort -u > "$RUNNER_TEMP/round.txt"
  echo "round $round: exit $status, $(wc -l < "$RUNNER_TEMP/round.txt") errors"
  if [ "$status" -eq 0 ]; then break; fi
  if [ ! -s "$RUNNER_TEMP/round.txt" ]; then echo 'BUILD FAILED WITHOUT CODE ERRORS'; tail -30 "$RUNNER_TEMP/build.txt"; exit 2; fi
  cat "$RUNNER_TEMP/round.txt" >> "$RUNNER_TEMP/errors.txt"
  cut -d'(' -f1 "$RUNNER_TEMP/round.txt" | sort -u | while read -r f; do mv "$proj/$f" "$proj/$f.broken"; done
done
if [ "$status" -ne 0 ]; then echo 'STILL BROKEN AFTER 5 ROUNDS'; exit 2; fi
bad=$(ls "$proj" | grep -c '\.broken$')
echo "files with errors: $bad of $total"
echo '--- errors per action and driver'
sed -E 's/^([A-Za-z0-9]+)_([A-Za-z0-9_]+)\.cs\([0-9]+,[0-9]+\): error /\2 | \1 | /' "$RUNNER_TEMP/errors.txt" | sort -u
echo '--- obsolete calls in the files that compile'
grep -oE '[A-Za-z0-9_]+\.cs\([0-9]+,[0-9]+\): warning CS06(12|18): .*' "$RUNNER_TEMP/build.txt" | sed -E 's/ \[.*csproj.*\]$//' | sort -u | head -20
echo '--- actions that only give a comment'
grep -lE '^        (// Not supported|/\* TODO|// Could not|// Code generation)' "$src"/*.cs | sed -E 's#.*/##' | tr '\n' ' '
echo
# Known leftovers: two taps in one test repeat a variable name, the three browser drivers are not Appium
# classes, and these four locators are on the client's main branch but not in a release yet
known='_twoTaps\.cs|^(Chromium|Safari|Gecko)_empty\.cs|_find_(ANDROID_PREDICATE|ANDROID_CLASS_CHAIN|TEXT|ANDROID_VIEWTAG)\.cs'
echo '--- broken files that are not a known leftover'
ls "$proj" | grep '\.broken$' | sed 's/\.broken$//' | grep -vE "$known" > "$RUNNER_TEMP/new.txt"
cat "$RUNNER_TEMP/new.txt"
echo "unexpected broken files: $(wc -l < "$RUNNER_TEMP/new.txt")"
[ ! -s "$RUNNER_TEMP/new.txt" ]