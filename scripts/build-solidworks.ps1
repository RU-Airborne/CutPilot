$ErrorActionPreference = 'Stop'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$output = Join-Path $PSScriptRoot '..\native-dist'
New-Item -ItemType Directory -Force $output | Out-Null
& $compiler /nologo /target:exe /platform:x64 /reference:System.Web.Extensions.dll /out:"$output\cutpilot-solidworks.exe" "$PSScriptRoot\..\native\SolidWorksBridge.cs"
if ($LASTEXITCODE -ne 0) { throw 'SolidWorks bridge compilation failed.' }
& "$output\cutpilot-solidworks.exe" --self-test
if ($LASTEXITCODE -ne 0) { throw 'SolidWorks bridge did not start.' }
