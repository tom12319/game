[xml]$xml = Get-Content 'C:\Users\user\.gemini\antigravity\brain\372b8439-9194-4802-9e1e-96212a5fed17\scratch\mxl_extracted\score.xml' -Encoding UTF8

$divisions = 1
$tempo = 130.0
$currentTime = 0.0
$events = @()

foreach ($m in $xml.'score-partwise'.part.measure) {
  foreach ($child in $m.ChildNodes) {
    if ($child.Name -eq 'attributes' -and $child.divisions) {
      $divisions = [double]$child.divisions
    }
    elseif ($child.Name -eq 'direction') {
      $sound = $child.SelectSingleNode('.//sound[@tempo]')
      if ($sound -and $sound.tempo) {
        $tempo = [double]$sound.tempo
      }
    }
    elseif ($child.Name -eq 'sound' -and $child.tempo) {
      $tempo = [double]$child.tempo
    }
    elseif ($child.Name -eq 'note') {
      $durTicks = 0.0
      if ($child.duration) { $durTicks = [double]$child.duration }
      $durSec = ($durTicks / $divisions) * (60.0 / $tempo)
      $isChord = ($null -ne $child.chord)

      $noteTime = $currentTime
      if ($isChord -and $events.Count -gt 0) {
        # Chord shares start time of previous non-chord note
        $noteTime = $lastNoteStartTime
      } else {
        $lastNoteStartTime = $currentTime
        $currentTime += $durSec
      }

      if ($null -ne $child.rest) {
        continue
      }

      $instId = ''
      if ($child.instrument -and $child.instrument.id) {
        $instId = $child.instrument.id
      }
      $tieStart = ($null -ne ($child.tie | Where-Object { $_.type -eq 'start' }))
      $tieStop  = ($null -ne ($child.tie | Where-Object { $_.type -eq 'stop' }))

      $events += [PSCustomObject]@{
        time     = [Math]::Round($noteTime, 3)
        duration = [Math]::Round($durSec, 3)
        inst     = $instId
        tieStart = $tieStart
        tieStop  = $tieStop
      }
    }
    elseif ($child.Name -eq 'forward') {
      $durTicks = [double]$child.duration
      $currentTime += ($durTicks / $divisions) * (60.0 / $tempo)
    }
  }
}

Write-Host "Total raw events: $($events.Count), Song end time: $([Math]::Round($currentTime, 2))s"

# Group events by exact time (within 1ms)
$grouped = $events | Group-Object { [Math]::Round($_.time, 3) }
$notes = @()
$id = 1
$lastAirTime = -10.0
$lastLane = 0
$tomStreak = 0

foreach ($grp in $grouped) {
  $t = [double]$grp.Name
  $items = $grp.Group

  $hasCrash = $items | Where-Object { $_.inst -in @('P1-I50','P1-I53','P1-I56','P1-I58') }
  $hasRide  = $items | Where-Object { $_.inst -in @('P1-I52','P1-I54') }
  $hasKick  = $items | Where-Object { $_.inst -in @('P1-I36','P1-I37') }
  $hasSnare = $items | Where-Object { $_.inst -in @('P1-I38','P1-I39') }
  $hasTom   = $items | Where-Object { $_.inst -in @('P1-I42','P1-I48','P1-I51') }
  $hasOpenHH = $items | Where-Object { $_.inst -eq 'P1-I47' }
  $hasClosedHH = $items | Where-Object { $_.inst -in @('P1-I43','P1-I45') }

  # 1. Crash / China / Splash -> Air
  if ($hasCrash -and ($t - $lastAirTime) -ge 0.25) {
    if ($id % 2 -eq 0) { $airLane = 1 } else { $airLane = 2 }
    $notes += [ordered]@{ id = $id++; type = 'air'; lane = $airLane; endLane = $airLane; time = $t; duration = 0 }
    $lastAirTime = $t
  } elseif ($hasRide -and -not $hasKick -and -not $hasSnare -and ($t - $lastAirTime) -ge 0.45) {
    $notes += [ordered]@{ id = $id++; type = 'air'; lane = 2; endLane = 2; time = $t; duration = 0 }
    $lastAirTime = $t
  }

  # 2. Kick + Snare together -> 2-note chord tap
  if ($hasKick -and $hasSnare) {
    $notes += [ordered]@{ id = $id++; type = 'tap'; lane = 0; endLane = 0; time = $t; duration = 0 }
    $notes += [ordered]@{ id = $id++; type = 'tap'; lane = 3; endLane = 3; time = $t; duration = 0 }
    $lastLane = 3
    continue
  }

  # 3. Tom rolls -> slide or alternating tap
  if ($hasTom) {
    $tomInst = $hasTom[0].inst
    $tomLane = switch ($tomInst) {
      'P1-I51' { 0 } # High Tom
      'P1-I48' { 1 } # Low Tom
      'P1-I42' { 3 } # Floor Tom
      default  { 2 }
    }
    $dur = [double]$hasTom[0].duration
    if ($hasTom[0].tieStart -or $dur -ge 0.55) {
      $notes += [ordered]@{ id = $id++; type = 'slide'; lane = $tomLane; endLane = 3 - $tomLane; time = $t; duration = [Math]::Round([Math]::Max(0.35, $dur), 3) }
    } else {
      $notes += [ordered]@{ id = $id++; type = 'tap'; lane = $tomLane; endLane = $tomLane; time = $t; duration = 0 }
    }
    $lastLane = $tomLane
    continue
  }

  # 4. Kick only -> outer lanes (0 or 3)
  if ($hasKick) {
    if ($lastLane -eq 0) { $lane = 3 } else { $lane = 0 }
    $notes += [ordered]@{ id = $id++; type = 'tap'; lane = $lane; endLane = $lane; time = $t; duration = 0 }
    $lastLane = $lane
    continue
  }

  # 5. Snare / Cross-stick only -> inner lanes (1 or 2)
  if ($hasSnare) {
    if ($lastLane -eq 1) { $lane = 2 } else { $lane = 1 }
    $dur = [double]$hasSnare[0].duration
    if ($hasSnare[0].tieStart -or $dur -ge 0.65) {
      $notes += [ordered]@{ id = $id++; type = 'hold'; lane = $lane; endLane = $lane; time = $t; duration = [Math]::Round($dur, 3) }
    } else {
      $notes += [ordered]@{ id = $id++; type = 'tap'; lane = $lane; endLane = $lane; time = $t; duration = 0 }
    }
    $lastLane = $lane
    continue
  }

  # 6. Open Hi-Hat -> Hold if sustained, else Tap
  if ($hasOpenHH) {
    $dur = [double]$hasOpenHH[0].duration
    if ($lastLane -eq 1) { $lane = 2 } else { $lane = 1 }
    if ($dur -ge 0.45 -or $hasOpenHH[0].tieStart) {
      $notes += [ordered]@{ id = $id++; type = 'hold'; lane = $lane; endLane = $lane; time = $t; duration = [Math]::Round($dur, 3) }
    } else {
      $notes += [ordered]@{ id = $id++; type = 'tap'; lane = $lane; endLane = $lane; time = $t; duration = 0 }
    }
    $lastLane = $lane
    continue
  }

  # 7. Closed/Pedal Hi-Hat alone -> alternating tap
  if ($hasClosedHH) {
    $lane = ($lastLane + 1) % 4
    $notes += [ordered]@{ id = $id++; type = 'tap'; lane = $lane; endLane = $lane; time = $t; duration = 0 }
    $lastLane = $lane
  }
}

Write-Host "Generated notes: $($notes.Count)"
$outPath = 'C:\Users\user\Desktop\DON TOUCH\game-main\assets\charts\no_use.json'
$notes | ConvertTo-Json -Depth 4 | Set-Content -Path $outPath -Encoding UTF8
