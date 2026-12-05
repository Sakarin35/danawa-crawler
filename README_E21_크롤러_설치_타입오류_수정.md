# Computerzone 4단계 E-2.1 — 크롤러 빌드 오류 안전 보완

## 대상
사용자 로그에서 확인된 `npm ci`의 lockfile 불일치 및 `npx tsc --noEmit`의 카테고리 타입 오류. 해당 작업은 **다나와 접속이나 Firestore 변경 없이** 가능합니다.

### 1) `npm ci` 문제: package-lock 동기화

이전 ZIP에 포함된 `package.json`과 현재 PC의 크롤러 `package.json`이 다릅니다. 현재 PC에서 사용 중인 `@imgly/background-removal` 등 의존성을 잠금 파일에 반영해야 합니다.

```powershell
cd C:\computerzone\danawa-crawler
npm install
```

`npm install`이 성공하면 `package-lock.json`이 갱신되고 의존성이 설치됩니다. 이후 필요할 때 `npm ci`를 다시 쓸 수 있습니다. **package.json과 package-lock.json은 커밋 시 함께 관리하세요.** `npm install`은 npm 패키지 설치/잠금 파일 수정만 수행하고 다나와 크롤링이나 Firestore 접근은 하지 않습니다. 설치 스크립트 실행은 패키지에 따라 다를 수 있습니다.

### 2) 카테고리 키를 실제 Firestore 경로로 통일

기존 업로드 원본 크롤러의 카테고리 값은 `Vga`, `Cpu`, `M.B`, `Memory`, `SSD`, `Case`, `Cooler`, `Power`입니다. 사용자 PC에서는 일부 타입/URL 매핑이 소문자로 바뀌어 E-2 패치와 불일치한 상태입니다.

```powershell
# ZIP의 scripts, tests, tsconfig.step4-safe.json을 크롤러 루트에 복사한 뒤
powershell -ExecutionPolicy Bypass -File .\scripts\repair-step4-e21.ps1
powershell -ExecutionPolicy Bypass -File .\scripts\repair-step4-e21.ps1 -Apply
node --test tests/step4-category-contract.test.cjs tests/step4-crawler-safe-upsert.test.cjs tests/step4-crawler-normalizer-bridge.test.cjs
npx tsc --noEmit -p tsconfig.step4-safe.json
```

스크립트는 실행 전에 `src/crawler.ts`와 `src/firebase-utils.ts`의 삭제 함수 부재를 검사합니다. `-Apply` 전에는 파일을 바꾸지 않습니다. `-Apply` 시 `src/types.ts`의 `ComponentType` 선언 한 줄과 `src/config.ts`의 카테고리 매핑 키만 변경합니다. 기존 URL·기타 타입·수동 데이터는 보존하고 원본은 백업 폴더에 저장합니다.

**중요:** `src/config.ts`에서 `mb`를 쓰면 안 됩니다. 메인보드 카테고리는 Firestore의 `M.B` 경로와 정확히 일치해야 합니다.

### 3) `crawler-with-bg-removal.ts` 관련 오류

사용자 PC의 `src/crawler-with-bg-removal.ts`와 `src/background-remover.ts`는 앞서 업로드된 원본 크롤러 ZIP에는 없었던 별도 파일입니다. E-2 패치는 해당 레거시 파일을 수정하지 않았으며, 현재 `initializeCrawledComponents` 함수는 과거 **컬렉션 초기화/삭제 기능과 연관될 위험**이 있어 무조건 다시 export해서는 안 됩니다.

- `src/background-remover.ts`의 `@imgly/background-removal` 모듈 오류는 1단계 설치 성공 시 해소될 수 있습니다.
- `src/crawler-with-bg-removal.ts`의 초기화 함수 import 오류와 두 번째 인자 오류는 구버전 API 호출이므로 소스를 확인한 뒤 **삭제 기능 없이 안전 저장 API로 갱신**해야 합니다.
- 이 두 파일이 `src/index.ts`의 진입 경로에 사용되지 않는 경우에만 `tsconfig.step4-safe.json`으로 현재 **안전 메인 크롤러 경로**를 별도 검사할 수 있습니다. 이는 전체 프로젝트 검사와 다르며, `npx tsc --noEmit` 전체 검사까지 통과했다는 뜻이 아닙니다.
- 이 구형 크롤러 파일은 검토 전 실행하지 마세요. 특히 `initializeCrawledComponents`를 빈 함수나 전체 초기화 함수로 임의 복원하지 마세요.

### 4) 최종 검증 범위

해당 자동 수정 스크립트는 **현재 PC에만 존재하는 레거시 소스를 직접 보지 못한 상태**에서 위 2개의 알려진 타입 오류를 안전하게 다루는 도구입니다. 사용 중인 실제 `src/crawler-with-bg-removal.ts`, `src/background-remover.ts`, `src/types.ts`, `src/config.ts`가 원본 ZIP과 달라 전체 빌드는 여전히 실패할 수 있습니다. 그 파일의 실제 내용을 확인해야 오류를 무리 없이 완전히 해소할 수 있습니다.

다나와 사이트가 복구되기 전까지 `npm run crawl`을 실행할 필요는 없습니다.
