#!/usr/bin/env bash
# Fork-only check: builds and runs the generated option lines, and three commands against a fake server. No device is used.
set -uo pipefail
src=$1 client=$2
proj="$RUNNER_TEMP/run"
mkdir -p "$proj"
cp "$src/Program.cs" "$proj/"
cat > "$proj/run.csproj" <<XML
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net8.0</TargetFramework>
    <RollForward>Major</RollForward>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Appium.WebDriver" Version="[$client]" />
  </ItemGroup>
</Project>
XML
dotnet build "$proj" --verbosity quiet -nologo || { echo 'BUILD FAILED'; exit 2; }
dotnet run --project "$proj" --no-build
