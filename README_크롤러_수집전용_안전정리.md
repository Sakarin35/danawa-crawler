# 다나와 크롤러 — 수집 전용 / 원본 JSONL / 안전 재개 패치

## 핵심 변경

기존 `npm run crawl` 경로에서 Firebase Admin SDK 초기화·Firestore 조회/쓰기를 제거했습니다. `src/crawler.ts`는 실제 다나와 상품을 읽은 즉시 `crawl-data/<실행ID>/products.jsonl`에 원본을 한 행씩 저장합니다. **PC별 절대경로를 코드에 저장하지 않으며 웹 프로젝트를 참조하지 않습니다.**

- 크롤링 원본: 카테고리, 상품 URL, 상품명, 가격, 이미지 URL, 상세 규격 원문, 설명, 수집시각; 타임스탬프로 매번 바뀌던 `id`는 저장하지 않습니다.
- 오류: `failures.jsonl`에 실패한 상품과 원인 기록. 부분 추출 결과가 존재하면 함께 남깁니다.
- 보고서: `summary.json` (`complete`, `failed`, `partial`) — 크롤링 도중 오류가 나면 이미 기록된 JSONL을 보존합니다.
- 재개: 같은 `CRAWL_RUN_ID`로 다시 실행할 때, JSONL에 **정상적으로 저장된 상품**만 상세 재수집을 생략합니다. 목록 페이지 탐색은 다시 수행하므로 완전한 중간 위치부터 재개는 아닙니다.
- HTML/PNG: 기본 **미저장**. 문제를 재현해야 할 때만 `CRAWLER_DEBUG_MEDIA=true`를 설정합니다.
- `MAX_PAGES`, `HEADLESS`: 환경변수 반영. 기존 `npm run crawl` 유지.

## 설치 위치 및 Git

압축파일의 최상위는 `src/`, `tests/`, `.gitignore` 등이므로 **크롤러 Git 저장소 루트에 바로 압축 해제**합니다. 웹 저장소 폴더에는 넣지 않습니다.

1. GitHub Desktop에서 `danawa-crawler` 변경 사항이 없는지 확인하거나 먼저 커밋/백업합니다.
2. ZIP을 해당 PC의 **danawa-crawler 루트**에 압축 해제합니다 (다른 PC의 절대경로는 사용하지 않습니다).
3. 기존 `src/crawler.ts`, `src/index.ts`, `src/config.ts`, `.gitignore`는 변경되므로 diff를 확인합니다.
4. 다음 오프라인 테스트를 실행합니다.

```powershell
cd C:\computerzone\danawa-crawler
node --test tests/raw-crawl-store.test.cjs tests/crawler-source-boundaries.test.cjs
npx tsc --noEmit -p tsconfig.crawl-only.json
```

※ 본 개발 환경에서는 새 테스트 **9개 통과 및 TS 구문 검사 통과**를 확인했습니다. 사용자의 전체 의존성이 설치된 PC에서 `npx tsc` 검사 결과는 별도로 확인해야 합니다. 실제 사이트 접속/Firestore 쓰기 테스트는 하지 않았습니다.

## 실제 사이트 복구 후 실행 예시

```powershell
# 동일 실행ID로 다시 실행하면 완료된 상품 상세페이지 재방문을 생략합니다.
$env:CRAWL_RUN_ID = 'danawa-20261205-01'
$env:HEADLESS = 'true'
$env:MAX_PAGES = '1'
# 기본: HTML/PNG를 만들지 않음
npm run crawl
```

결과:

```
danawa-crawler/
  crawl-data/
    danawa-20261205-01/
      products.jsonl
      failures.jsonl  # 실패가 있을 때만 생성
      summary.json
```

현재 다나와 사이트 점검으로 실제 수집은 실행하지 마세요. 상품 수집 결과 `products.jsonl`은 로컬 생성물로서 **GitHub에 올리지 않습니다**. 긴 수집 작업의 결과가 중요하다면 외장 디스크/클라우드에 별도 백업하세요.

## 기존 서비스 계정 키에 대한 필수 보안 조치

최신 GitHub ZIP에 `serviceAccountKey.json`이 실제 포함되어 있습니다. `.gitignore`가 적절하더라도 **이미 Git에서 추적 중이면 제외되지 않습니다**.

```powershell
# 크롤러 저장소에서
 git ls-files -- serviceAccountKey.json
 git rm --cached -- serviceAccountKey.json
```

`git rm --cached`는 현재 PC의 파일을 삭제하지 않고 Git 추적만 제거합니다. GitHub Desktop에서 커밋/Push하세요. **이전 커밋에 비공개 키가 남으므로 Google Cloud IAM에서 해당 키를 반드시 폐기**하세요. `.gitignore`만 고쳐서는 과거 노출을 해결하지 못합니다. 새로 발급할 필요도 없을 수 있습니다. 현재 수집 전용 크롤러는 Firebase 인증이 불필요합니다. 비공개 키를 채팅으로 전송하지 마세요.

기존 `step4-e21-backup-...` 폴더도 ZIP에 포함됐습니다. 보관이 필요하면 Git 외부로 이동하고, 추적을 해제하려면 다음을 실행하세요.

```powershell
 git rm --cached -r -- step4-e21-backup-20261205-183429
```

`debug/`는 ZIP에 없으므로 현재 `.gitignore` 규칙이 적용된 것으로 보입니다. 하지만 `.gitignore`는 **로컬 디스크 용량을 줄여주지 않습니다**. 기존 폴더의 HTML/PNG는 필요 여부 확인 후 로컬에서 별도로 정리하세요.

## 아직 남아 있는 구형 기능 — 의도적으로 자동 삭제하지 않음

- `src/firebase-utils.ts`, `src/safe-upsert-core.ts`, `scripts/step4/e6-*.cjs`: 이전의 Firestore 직접 연결·기존 DB 재정규화 경로. **새 메인 크롤러는 사용하지 않습니다.** 웹 저장소로 DB 반영 기능을 이관한 뒤 제거하는 것이 안전합니다.
- `src/index-bg.ts`, `src/crawler-with-bg-removal.ts`, `src/background-remover.ts`: 과거 배경제거 크롤러. `npm run crawl`과는 별개이고 과거 DB API를 사용하므로 **실행하지 마세요**. 배경제거 기능 유지 여부를 결정한 후 제거/개편해야 합니다.
- `src/catalog-normalization/`과 정규화 테스트: 크롤러를 순수 수집 도구로 유지한다면 불필요합니다. 다만 현재 패키지는 기존 소스/테스트 삭제로 인한 부작용을 피하기 위해 그대로 둡니다.

`tsconfig.crawl-only.json`은 새 주 수집 경로만 검사하므로 **구형 파일을 포함하는 전체 TypeScript 검사 통과를 뜻하지 않습니다**.

## 웹 프로젝트와 연결

**아직 웹 프로젝트의 JSONL 가져오기·정규화·DB 안전 반영 과정은 구현되지 않았습니다.** 이번 패치는 크롤러에서 원본을 보존하는 단계입니다. 다음 작업에서 웹 저장소에 `products.jsonl → 같은 정규화 함수 → 안전 비교/갱신` 작업을 두고, 읽기 전용 미리보기 후 소량 반영을 검증해야 합니다. 크롤러가 DB 권한을 직접 가지도록 되돌리지 마세요.
