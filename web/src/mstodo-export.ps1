# Speichert alle Listen und Aufgaben aus Microsoft To Do in einer Datei für den Import in Häkchen.
# Liest nur, ändert nichts. Die Anmeldung läuft auf der Seite von Microsoft, das Skript sieht kein Passwort.
# Der Zugang gilt etwa eine Stunde und wird nirgends gespeichert.
param(
  [string]$Out = (Join-Path $PSScriptRoot 'microsoft-todo.json'),
  [string]$Login = 'https://login.microsoftonline.com/common/oauth2/v2.0',
  [string]$Graph = 'https://graph.microsoft.com/v1.0',
  [switch]$NoBrowser
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$client = '14d82eec-204b-4c2f-b7e8-296a70dab67e' # "Microsoft Graph Command Line Tools", ein Programm von Microsoft

function Get-Status($err) { if ($err.Exception.Response) { [int]$err.Exception.Response.StatusCode } else { 0 } }

# Liefert den unveränderten JSON-Text. Bytes selbst lesen, weil PowerShell 5 Umlaute sonst falsch deuten kann.
function Get-Raw([string]$url) {
  for ($try = 1; ; $try++) {
    try {
      $r = Invoke-WebRequest -UseBasicParsing -Uri $url -Headers @{ Authorization = "Bearer $script:token" }
      return [Text.Encoding]::UTF8.GetString($r.RawContentStream.ToArray())
    } catch {
      $s = Get-Status $_
      if ($try -ge 6 -or ($s -ne 429 -and $s -lt 500 -and $s -ne 0)) { throw }
      Start-Sleep -Seconds ([Math]::Min(30, [Math]::Pow(2, $try)))
    }
  }
}

# Folgt den Seitenverweisen und gibt alle Seiten zurück.
function Get-Pages([string]$url) {
  $pages = @()
  while ($url) {
    $raw = Get-Raw $url
    $pages += $raw
    $url = (ConvertFrom-Json $raw).'@odata.nextLink'
  }
  return ,$pages
}

try {
  $code = Invoke-RestMethod -Method Post -Uri "$Login/devicecode" -Body @{ client_id = $client; scope = 'https://graph.microsoft.com/Tasks.Read' }
  Write-Host ''
  Write-Host "1. Diese Seite öffnen:    $($code.verification_uri)"
  Write-Host "2. Diesen Code eingeben:  $($code.user_code)" -ForegroundColor Green
  Write-Host '3. Mit dem Microsoft-Konto anmelden und den Lesezugriff erlauben.'
  Write-Host ''
  if (-not $NoBrowser) { Start-Process $code.verification_uri }
  Write-Host 'Warte auf die Anmeldung ...'
  $script:token = $null
  $wait = [int]$code.interval
  $until = (Get-Date).AddSeconds([int]$code.expires_in)
  while (-not $script:token) {
    if ((Get-Date) -gt $until) { throw 'Der Code ist abgelaufen. Bitte das Skript neu starten.' }
    Start-Sleep -Seconds $wait
    try {
      $script:token = (Invoke-RestMethod -Method Post -Uri "$Login/token" -Body @{ client_id = $client; grant_type = 'urn:ietf:params:oauth:grant-type:device_code'; device_code = $code.device_code }).access_token
    } catch {
      $text = "$($_.ErrorDetails.Message)"
      if (-not $text -and $_.Exception.Response -is [Net.HttpWebResponse]) {
        $stream = $_.Exception.Response.GetResponseStream()
        if ($stream.CanSeek) { $stream.Position = 0 }
        $text = (New-Object IO.StreamReader($stream)).ReadToEnd()
      }
      if ($text -match 'authorization_pending') { continue }
      if ($text -match 'slow_down') { $wait += 5; continue }
      if ($text -match 'declined|access_denied') { throw 'Die Anmeldung wurde abgelehnt.' }
      if ($text -match 'expired') { throw 'Der Code ist abgelaufen. Bitte das Skript neu starten.' }
      throw
    }
  }
  Write-Host 'Angemeldet. Listen werden gelesen ...'

  $lists = @()
  foreach ($page in (Get-Pages "$Graph/me/todo/lists")) { $lists += (ConvertFrom-Json $page).value }
  $parts = @()
  foreach ($list in $lists) {
    $base = "$Graph/me/todo/lists/$([Uri]::EscapeDataString($list.id))/tasks"
    try { $pages = Get-Pages ($base + '?$expand=checklistItems') }
    catch {
      if ((Get-Status $_) -ne 400 -and (Get-Status $_) -ne 501) { throw }
      $pages = Get-Pages $base
    }
    $count = 0
    $steps = @()
    foreach ($page in $pages) {
      foreach ($task in (ConvertFrom-Json $page).value) {
        $count++
        # Falls Microsoft die Schritte nicht gleich mitliefert, einzeln nachfragen.
        if ($null -eq $task.PSObject.Properties['checklistItems']) {
          foreach ($s in (Get-Pages "$base/$([Uri]::EscapeDataString($task.id))/checklistItems")) { $steps += '{"task":' + (ConvertTo-Json $task.id) + ',"page":' + $s + '}' }
        }
      }
    }
    Write-Host ("  {0}: {1}" -f $list.displayName, $count)
    $parts += '{"list":' + (ConvertTo-Json $list -Depth 5 -Compress) + ',"pages":[' + ($pages -join ',') + '],"steps":[' + ($steps -join ',') + ']}'
  }
  [IO.File]::WriteAllText($Out, '{"format":"haekchen-mstodo","lists":[' + ($parts -join ',') + ']}', (New-Object Text.UTF8Encoding $false))
  Write-Host ''
  Write-Host "Fertig. Diese Datei in Häkchen auswählen: $Out" -ForegroundColor Green
} catch {
  Write-Host ''
  Write-Host "Das hat nicht geklappt: $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
