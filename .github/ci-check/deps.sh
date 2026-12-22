#!/usr/bin/env bash
# Fork-only check: resolves java-client, Selenium and JUnit from Maven Central.
set -euo pipefail
client=$1 selenium=$2 out=$3
mkdir -p "$out" "$RUNNER_TEMP/pom"
pin=''
if [ -n "$selenium" ]; then
  for a in selenium-api selenium-remote-driver selenium-support; do
    pin+="<dependency><groupId>org.seleniumhq.selenium</groupId><artifactId>$a</artifactId><version>$selenium</version></dependency>"
  done
fi
cat > "$RUNNER_TEMP/pom/pom.xml" <<EOF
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
EOF
mvn -q -B -f "$RUNNER_TEMP/pom/pom.xml" dependency:copy-dependencies -DoutputDirectory="$out"
ls "$out" | grep -E '^(java-client|selenium-(api|remote)|junit)'
