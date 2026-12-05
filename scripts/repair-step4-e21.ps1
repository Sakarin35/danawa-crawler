param([switch]$Apply)
$ErrorActionPreference = 'Stop'

# This script has no network, Firebase, Selenium, or database access.
$root = Split-Path -Parent $PSScriptRoot
$typesPath = Join-Path $root 'src/types.ts'
$configPath = Join-Path $root 'src/config.ts'
$safeCore = Join-Path $root 'src/safe-upsert-core.ts'
$crawler = Join-Path $root 'src/crawler.ts'
$firebase = Join-Path $root 'src/firebase-utils.ts'

foreach ($path in @($typesPath, $configPath, $safeCore, $crawler, $firebase)) {
  if (-not (Test-Path -LiteralPath $path)) { throw "필수 파일이 없습니다: $path (스크립트를 크롤러 루트의 scripts 폴더에 배치하세요)" }
}

$crawlerText = [System.IO.File]::ReadAllText($crawler)
$firebaseText = [System.IO.File]::ReadAllText($firebase)
if ($crawlerText -match 'clearFirebaseCollection' -or $firebaseText -match 'clearFirebaseCollection|\.delete\(') {
  throw '삭제 가능 코드가 존재합니다. 자동 변경을 중단합니다. 기존 크롤러와 E-2 패치 적용 상태를 확인하세요.'
}
$coreText = [System.IO.File]::ReadAllText($safeCore)
if ($coreText -notmatch "crawled_components" -or $coreText -notmatch 'category') {
  throw 'E-2 안전 저장 코어를 확인할 수 없습니다. 변경하지 않습니다.'
}

$typeOld = [System.IO.File]::ReadAllText($typesPath)
$configOld = [System.IO.File]::ReadAllText($configPath)
$typeExpr = '(?m)^[ \t]*export[ \t]+type[ \t]+ComponentType[ \t]*=[^\r\n]*'
if ([regex]::Matches($typeOld, $typeExpr).Count -ne 1) { throw 'ComponentType 선언이 한 줄로 하나 존재해야 합니다. 다른 파일 버전이므로 자동 변경하지 않습니다.' }
$typeLine = 'export type ComponentType = "Vga" | "Cpu" | "M.B" | "Memory" | "SSD" | "Case" | "Cooler" | "Power"'
$typeNew = [regex]::Replace($typeOld, $typeExpr, $typeLine)

$start = $configOld.IndexOf('export const CATEGORY_URLS')
if ($start -lt 0) { throw 'CATEGORY_URLS 선언을 찾지 못했습니다.' }
$brace = $configOld.IndexOf('{', $start)
$end = $configOld.IndexOf('}', $brace)
if ($brace -lt 0 -or $end -lt 0) { throw 'CATEGORY_URLS 경계를 찾지 못했습니다.' }
$block = $configOld.Substring($brace + 1, $end - $brace - 1)
$aliases = @{
 'vga' = 'Vga'; 'cpu' = 'Cpu'; 'mb' = '"M.B"'; 'm.b' = '"M.B"'
 'memory' = 'Memory'; 'ssd' = 'SSD'; 'case' = 'Case'; 'cooler' = 'Cooler'; 'power' = 'Power'
}
$keyPattern = '(?m)^([ \t]*)(?:["'']?)(Vga|vga|Cpu|cpu|M\.B|m\.b|mb|Memory|memory|SSD|ssd|Case|case|Cooler|cooler|Power|power)(?:["'']?)([ \t]*:)'
$fixedBlock = [regex]::Replace($block, $keyPattern, {
  param($m)
  $lookup = $m.Groups[2].Value.ToLowerInvariant()
  if (-not $aliases.ContainsKey($lookup)) { throw "지원하지 않는 카테고리 키: $lookup" }
  return $m.Groups[1].Value + $aliases[$lookup] + $m.Groups[3].Value
})
$keyMatches = [regex]::Matches($fixedBlock, $keyPattern)
$keys = @($keyMatches | ForEach-Object { $_.Groups[2].Value })
if ($keys.Count -ne 8 -or (@($keys | Select-Object -Unique).Count -ne 8)) {
  throw "CATEGORY_URLS에서 8개 고유 카테고리를 확인하지 못했습니다. 관측값: $($keys -join ', ')"
}
$configNew = $configOld.Substring(0, $brace + 1) + $fixedBlock + $configOld.Substring($end)

Write-Host "대상 폴더: $root"
Write-Host 'TypeScript ComponentType 및 CATEGORY_URLS를 Firestore 경로 Vga/Cpu/M.B/Memory/SSD/Power/Case/Cooler로 통일합니다.'
Write-Host '실제 다나와 접속 및 Firestore 읽기/쓰기 없음.'
if (-not $Apply) {
  Write-Host '미리보기 전용입니다. 실제 파일을 수정하려면 -Apply를 지정하세요.'
  exit 0
}
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backup = Join-Path $root "step4-e21-backup-$stamp"
New-Item -ItemType Directory -Path $backup -Force | Out-Null
Copy-Item -LiteralPath $typesPath -Destination (Join-Path $backup 'types.ts')
Copy-Item -LiteralPath $configPath -Destination (Join-Path $backup 'config.ts')
[System.IO.File]::WriteAllText($typesPath, $typeNew, [System.Text.UTF8Encoding]::new($false))
[System.IO.File]::WriteAllText($configPath, $configNew, [System.Text.UTF8Encoding]::new($false))
Write-Host "적용 완료. 원본 백업: $backup"
