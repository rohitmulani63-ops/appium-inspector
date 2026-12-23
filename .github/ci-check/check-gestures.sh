#!/usr/bin/env bash
# Fork-only check: compiles or parses every generated file and lists the broken ones.
# usage: check.sh <directory with one folder per client> <java|cs|scripts> <client version>
set -uo pipefail
gen=$1 what=$2 client=${3-}
work="$RUNNER_TEMP/check"
mkdir -p "$work"
: > "$work/bad.txt"

report() {
  local id=$1 total=$2
  if [ "$total" -lt 60 ]; then echo "too few files for $id: $total"; exit 2; fi
  echo "=== $id: $total files, broken: $(grep -c "^$id " "$work/bad.txt")"
  echo "  gestures broken: $(grep "^$id gesture_" "$work/bad.txt" | sed "s/^$id gesture_//" | tr '\n' ' ')"
  echo "  commands broken when recorded once: $(grep "^$id once_" "$work/bad.txt" | sed "s/^$id once_//" | tr '\n' ' ')"
  # only those that are fine when recorded once
  echo "  commands broken only when recorded twice: $(grep "^$id twice_" "$work/bad.txt" | sed "s/^$id twice_//" | while read -r c; do grep -qx "$id once_$c" "$work/bad.txt" || echo "$c"; done | tr '\n' ' ')"
}

case "$what" in
java)
  mkdir -p "$work/pom" "$work/libs"
  selenium=4.50.0
  if [ "$client" = 9.1.0 ]; then selenium=4.17.0; fi
  pin=''
  for a in selenium-api selenium-remote-driver selenium-support; do
    pin+="<dependency><groupId>org.seleniumhq.selenium</groupId><artifactId>$a</artifactId><version>$selenium</version></dependency>"
  done
  cat > "$work/pom/pom.xml" <<XML
<project xmlns="http://maven.apache.org/POM/4.0.0">
  <modelVersion>4.0.0</modelVersion>
  <groupId>check</groupId><artifactId>check</artifactId><version>1</version>
  <dependencies>
    $pin
    <dependency><groupId>io.appium</groupId><artifactId>java-client</artifactId><version>$client</version></dependency>
    <dependency><groupId>junit</groupId><artifactId>junit</artifactId><version>4.13.2</version></dependency>
    <dependency><groupId>org.junit.jupiter</groupId><artifactId>junit-jupiter-api</artifactId><version>5.11.4</version></dependency>
  </dependencies>
</project>
XML
  mvn -q -B -f "$work/pom/pom.xml" dependency:copy-dependencies -DoutputDirectory="$work/libs" || exit 2
  java -version 2>&1 | head -1
  for id in j4 j5; do
    mkdir -p "$work/classes-$id"
    javac -proc:none -XDshould-stop.ifError=FLOW -Xmaxerrs 5000 -cp "$work/libs/*" -d "$work/classes-$id" "$gen/$id"/*.java 2> "$work/$id.txt"
    status=$?
    grep -E '\.java:[0-9]+: error' "$work/$id.txt" | sed -E 's#.*/([A-Za-z0-9_]+)\.java:[0-9]+: error: .*#\1#' | sort -u | sed "s/^/$id /" >> "$work/bad.txt"
    if [ "$status" -ne 0 ] && ! grep -q "^$id " "$work/bad.txt"; then echo 'JAVAC FAILED WITHOUT CODE ERRORS'; tail -20 "$work/$id.txt"; exit 2; fi
    report "$id" "$(ls "$gen/$id" | wc -l)"
    echo "  gesture errors:"
    grep -E 'gesture_[a-z_]+\.java:[0-9]+: error' "$work/$id.txt" | sed -E 's#.*/([a-z_]+)\.java:[0-9]+: error: #    \1 | #' | sort | uniq -c
  done
  ;;
cs)
  proj="$work/proj"
  mkdir -p "$proj"
  cp "$gen/cs"/*.cs "$proj/"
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
  dotnet restore "$proj" --verbosity quiet || { echo 'RESTORE FAILED'; exit 2; }
  : > "$work/cs-errors.txt"
  for round in 1 2 3 4 5; do
    dotnet build "$proj" --no-restore --verbosity quiet -nologo -clp:NoSummary > "$work/build.txt" 2>&1
    status=$?
    grep -oE '[A-Za-z0-9_]+\.cs\([0-9]+,[0-9]+\): error CS[0-9]+: .*' "$work/build.txt" | sed -E 's/ \[.*csproj.*\]$//' | sort -u > "$work/round.txt"
    if [ "$status" -eq 0 ]; then break; fi
    if [ ! -s "$work/round.txt" ]; then echo 'BUILD FAILED WITHOUT CODE ERRORS'; tail -30 "$work/build.txt"; exit 2; fi
    cat "$work/round.txt" >> "$work/cs-errors.txt"
    # The compiler hides type errors while a file has syntax errors, so take the broken files out and repeat
    cut -d'(' -f1 "$work/round.txt" | sort -u | while read -r f; do mv "$proj/$f" "$proj/$f.broken"; done
  done
  if [ "$status" -ne 0 ]; then echo 'STILL BROKEN AFTER 5 ROUNDS'; exit 2; fi
  cut -d'(' -f1 "$work/cs-errors.txt" | sed 's/\.cs$//' | sort -u | sed 's/^/cs /' >> "$work/bad.txt"
  report cs "$(ls "$gen/cs" | wc -l)"
  echo "  gesture errors:"
  grep '^gesture_' "$work/cs-errors.txt" | sed -E 's/\.cs\([0-9]+,[0-9]+\): error / | /; s/^/    /' | sort -u
  ;;
scripts)
  python3 -m venv "$work/venv" && "$work/venv/bin/pip" -q install robotframework==7.3.2 robotframework-appiumlibrary || exit 2
  "$work/venv/bin/pip" list 2> /dev/null | grep -i -E 'robot|appium'
  for id in wdio oxygen python ruby robot; do
    for f in "$gen/$id"/*; do
      case "$id" in
      wdio | oxygen) node --check "$f" ;;
      python) python3 -m py_compile "$f" ;;
      ruby) ruby -c "$f" ;;
      robot) "$work/venv/bin/robot" --dryrun --output NONE --log NONE --report NONE "$f" ;;
      esac > "$work/one.txt" 2>&1 || {
        name=$(basename "$f")
        echo "$id ${name%.*}" >> "$work/bad.txt"
        cp "$work/one.txt" "$work/last-$id.txt"
      }
    done
    report "$id" "$(ls "$gen/$id" | grep -vc __pycache__)"
    if [ -f "$work/last-$id.txt" ]; then echo '  last error:'; grep -v '^ *$' "$work/last-$id.txt" | head -12 | sed 's/^/    /'; fi
  done
  ;;
esac
# Red as soon as any recording with gestures is broken
! grep -q ' gesture_' "$work/bad.txt"
