# E-5: 두 GitHub 저장소의 정규화 코드 동일하게 유지

웹 프로젝트와 다나와 크롤러는 별도 Git 저장소입니다. 공유 폴더, 절대경로, 환경변수 연결, Git submodule을 사용하지 않습니다.

**각 ZIP은 해당 저장소의 루트에만 풀어주세요.** 다른 프로젝트나 공통 상위 폴더에 풀 필요가 없습니다.

- `Computerzone_4단계_E5_웹저장소_동일정규화파일.zip` -> 웹 저장소 루트. 내부 경로 `lib/*.ts`
- `Computerzone_4단계_E5_크롤러저장소_동일정규화파일.zip` -> 크롤러 저장소 루트. 내부 경로 `src/catalog-normalization/*.ts`, `src/normalization-bridge.ts`, `tests/*`

양쪽 정규화 TypeScript 5개는 파일 내용이 **바이트 단위로 동일**합니다. 상대 import(`./`)만 사용하므로 서로 다른 폴더에서 독립적으로 작동합니다.

## 설치

1. 웹 저장소에서 Git 커밋으로 백업 후 **웹 ZIP만** 덮어씁니다.
2. 크롤러 저장소에서 Git 커밋으로 백업 후 **크롤러 ZIP만** 덮어씁니다.
3. GitHub Desktop에서 저장소를 각각 Commit / Push합니다. ZIP 파일 자체는 Push할 필요가 없습니다.

## 테스트

웹 저장소:

```
node --test tests/step4-crawler-enrichment.test.mjs tests/step4-crawl-upsert-adapter.test.mjs tests/step4-e3-evidence-parser.test.mjs tests/step4-e3-compat-integration.test.mjs tests/step4-e3-summary.test.mjs
npx tsc --noEmit
npm run build
```

크롤러 저장소:

```
node --test tests/step4-crawler-normalizer-bridge.test.cjs tests/step4-e3-bridge-offline.test.cjs tests/step4-crawler-safe-upsert.test.cjs tests/step4-category-contract.test.cjs
npx tsc --noEmit -p tsconfig.step4-safe.json
```

위 테스트는 네트워크 크롤링이나 DB 쓰기를 요청하지 않습니다. 다나와가 복구되기 전까지 `npm run crawl`을 실행할 필요가 없습니다.

## 이후 동기화 규칙

정규화 코드를 수정할 때는 같은 변경을 양쪽 저장소의 동명 `.ts` 파일에 복사하고, 각각 Commit / Push합니다. 파일명과 내용이 다르면 운영 파서가 불일치할 수 있으므로 주의하세요.

`COMPUTERZONE_APP_DIR`은 **크롤러에서 사용하지 않습니다.** E-4 로컬 브리지가 `src/catalog-normalization/` 파일을 불러옵니다. 어떤 PC에서도 폴더 구조는 자유입니다.

## SHA-256 (양쪽 동일)
- `component-specs-schema.ts`: `1bcd3f773d725efa0f0cab198808c5b84d4df3850e9e9eeb9d8d2cb5fb8844f7`
- `component-normalization.ts`: `852cf119fc9062d974c8152dc0574649567b0556a27f6d19ebf6447e339d69d3`
- `step3-candidate-screening.ts`: `7f09da8449d0662af0831a65531d5211f42f4e13a4e6b70d22b42a8dadcd7f14`
- `crawler-normalization-pipeline.ts`: `23584538d34da909a32d97e8d4fa0773a27ba4fbc63ae37322a4726639758757`
- `crawler-spec-enrichment.ts`: `ecf80c9d4d159d771b2d371f74e431f0639d0b97bc0d571165b20c8fe616352a`

## 주의사항

기존 Firestore에 있는 5,536개 제품의 재정규화를 자동 수행하는 패키지는 아닙니다. 운영 저장 모드는 기본 dry-run으로 계속 유지해야 하며, 실제 재크롤링+저장은 별도 검증 후 적용하세요.
