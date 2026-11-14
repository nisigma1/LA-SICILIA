$ErrorActionPreference = 'Stop'
if ($env:GITHUB_REPOSITORY -ne 'nisigma1/fox-pos' -or $env:GITHUB_EVENT_NAME -ne 'workflow_dispatch' -or
    $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows' -or -not $env:GH_TOKEN) {
  throw 'REL-01E retrieval requires the private Windows QA job'
}

function Get-RepositoryJson([string]$Endpoint) {
  $json = gh api "repos/nisigma1/fox-pos/$Endpoint"
  if ($LASTEXITCODE -ne 0) { throw "Required GitHub object is unavailable: $Endpoint" }
  $json | ConvertFrom-Json
}

function Save-RepositoryFile([string]$Endpoint, [string]$Destination) {
  # curl drops Authorization when the API redirects to a different host.
  $authorization = 'header = "Authorization: Bearer ' + $env:GH_TOKEN + '"'
  $status = $authorization | curl.exe --disable --config - --silent --show-error --fail --location --proto '=https' --proto-redir '=https' --max-time 180 `
    --header 'Accept: application/octet-stream' `
    --write-out '%{http_code}' --output $Destination "https://api.github.com/repos/nisigma1/fox-pos/$Endpoint"
  if ($LASTEXITCODE -ne 0 -or $status -cne '200') {
    throw "Required GitHub download failed: $Endpoint (HTTP $status)"
  }
}

# Pin the copies in the QA prerelease independently of the archived drafts and Actions artifact.
$installers = @(
  @{ Id=720705111; Name='FOX-Setup-0.4.2-x64.exe'; Size=111763644; Sha256='8c200e871f399ac4e22d61061d9a55fa2f314b49ecdfbbdc1a294c890f9abb9e' },
  @{ Id=720705119; Name='FOX-Setup-0.5.0-qa.1-x64.exe'; Size=111791362; Sha256='eca6da08eaed580fdd0657e97c2deeed551ecfb6480341a287596da7fec7991e' },
  @{ Id=720705110; Name='MALERA-POS-Setup-0.7.2-rc.4-x64.exe'; Size=112683651; Sha256='848f91a60c5cd4f611e5dbe63b543ff2c46441f9e6a219f9e664d9a65f5cb2d0' }
)
$release = Get-RepositoryJson 'releases/437575203'
if ($release.id -ne 437575203 -or $release.draft -ne $false -or $release.prerelease -ne $true -or
    $release.tag_name -cne 'malera-qa-upgrade-r3-v1' -or
    $release.target_commitish -cne '24090f2fe8965f0c0544c18709979f44e0a2c3b6' -or
    $release.assets.Count -ne $installers.Count) {
  throw 'Unexpected REL-01E QA prerelease'
}

$directory = New-Item -ItemType Directory -Path 'work/rel-01e-installers'
foreach ($installer in $installers) {
  $asset = @($release.assets | Where-Object id -EQ $installer.Id)
  if ($asset.Count -ne 1 -or $asset[0].name -cne $installer.Name -or $asset[0].size -ne $installer.Size -or
      $asset[0].state -cne 'uploaded' -or $asset[0].digest -cne "sha256:$($installer.Sha256)") {
    throw "QA release inventory mismatch for $($installer.Name)"
  }

  $destination = Join-Path $directory.FullName $installer.Name
  Save-RepositoryFile "releases/assets/$($installer.Id)" $destination
  $file = Get-Item -LiteralPath $destination
  $hash = (Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($file.Length -ne $installer.Size -or $hash -cne $installer.Sha256) {
    throw "Installer integrity check failed: $($installer.Name)"
  }
  Write-Host "Verified $($installer.Name) (asset $($installer.Id), $($file.Length) bytes, SHA-256 $hash)"
}
