<#
  Instala o "runner local" do GitHub Actions neste PC (Windows).
  Assim, o Reel do Instagram é baixado do YouTube pelo SEU IP (sem bot-check)
  quando você clica em "Postar agora" no painel do site.

  Uso (PowerShell normal, não precisa ser administrador):
    powershell -ExecutionPolicy Bypass -File .\instalar-runner-windows.ps1
#>
param(
  [string]$RepoUrl = 'https://github.com/MiguelQueiroz010/bitmundonet',
  [string]$Dir = "$env:USERPROFILE\actions-runner-bitraiden"
)
$ErrorActionPreference = 'Stop'

Write-Host "`n[1/5] Token de registro" -ForegroundColor Cyan
Write-Host "No GitHub abra: $RepoUrl/settings/actions/runners/new"
Write-Host "Escolha Windows / x64 e copie o token que aparece depois de '--token' (vale 1 hora)."
$token = Read-Host 'Cole o token aqui'
if (-not $token) { throw 'Token vazio.' }

Write-Host "`n[2/5] Programas necessários (Git, Node, Python, ffmpeg, yt-dlp)" -ForegroundColor Cyan
function Need($cmd, $wingetId) {
  if (Get-Command $cmd -ErrorAction SilentlyContinue) { Write-Host "  ok: $cmd"; return }
  Write-Host "  instalando $wingetId ..."
  winget install --id $wingetId -e --silent --accept-package-agreements --accept-source-agreements | Out-Null
}
Need 'git'    'Git.Git'
Need 'node'   'OpenJS.NodeJS.LTS'
Need 'python' 'Python.Python.3.12'
Need 'ffmpeg' 'Gyan.FFmpeg'
Need 'yt-dlp' 'yt-dlp.yt-dlp'
# recarrega o PATH desta sessão
$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')
foreach ($c in 'git','node','ffmpeg','yt-dlp') {
  if (-not (Get-Command $c -ErrorAction SilentlyContinue)) {
    Write-Warning "$c ainda não aparece no PATH. Feche e abra o PowerShell e rode este script de novo."
  }
}

Write-Host "`n[3/5] Baixando o runner do GitHub" -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $Dir | Out-Null
$rel = Invoke-RestMethod 'https://api.github.com/repos/actions/runner/releases/latest' -Headers @{ 'User-Agent' = 'bitraiden-setup' }
$asset = $rel.assets | Where-Object { $_.name -like 'actions-runner-win-x64-*.zip' } | Select-Object -First 1
$zip = Join-Path $Dir 'runner.zip'
Invoke-WebRequest $asset.browser_download_url -OutFile $zip
Expand-Archive $zip -DestinationPath $Dir -Force
Remove-Item $zip

Write-Host "`n[4/5] Registrando o runner (rótulo: bitraiden-local)" -ForegroundColor Cyan
Push-Location $Dir
& .\config.cmd --url $RepoUrl --token $token --name "bitraiden-$env:COMPUTERNAME" --labels bitraiden-local --unattended --replace
Pop-Location

Write-Host "`n[5/5] Iniciar junto com o Windows" -ForegroundColor Cyan
$startup = [Environment]::GetFolderPath('Startup')
$cmdFile = Join-Path $startup 'bitraiden-runner.cmd'
"@echo off`r`ncd /d `"$Dir`"`r`nstart `"Runner Bit.Raiden`" /min run.cmd`r`n" | Set-Content -Encoding ASCII $cmdFile
Write-Host "  criado: $cmdFile"
Start-Process -FilePath (Join-Path $Dir 'run.cmd') -WorkingDirectory $Dir -WindowStyle Minimized

Write-Host "`nPronto! O runner está ligado. Falta 1 passo no GitHub:" -ForegroundColor Green
Write-Host "  $RepoUrl/settings/variables/actions  ->  New repository variable"
Write-Host "  Nome: LOCAL_RUNNER    Valor: true"
