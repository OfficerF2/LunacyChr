param([switch]$Clean)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$project = Join-Path $PSScriptRoot 'work/src'
$edition = 'Windows'
if ($Clean) {
    $edition = 'Windows-Clean'
    $project = Join-Path $PSScriptRoot 'work/clean-build'
    New-Item -ItemType Directory -Force $project | Out-Null
    Get-ChildItem work/src | Where-Object { $_.Extension -in '.cs','.ico','.manifest','.csproj' -or $_.Name -in 'ui','Chrome-Edge' } |
        Copy-Item -Destination $project -Recurse -Force
    Copy-Item work/clean/Program.cs "$project/Program.cs" -Force
}
if ((Get-FileHash work/core/xray.exe).Hash -ne 'AE822A90C80378365C4656B6606B3F226D36AA7CD4C1255C37FB8F031FCAB3EB') { throw 'Xray checksum mismatch' }
$target = Join-Path $PSScriptRoot "outputs/$edition"
dotnet build "$project/LunacyChr.csproj" -c Release -o $target
if ($LASTEXITCODE) { exit $LASTEXITCODE }
Copy-Item licenses -Destination $target -Recurse -Force
Copy-Item docs/Windows.md -Destination $target -Force
Write-Output "$target/LunacyChr.exe"
