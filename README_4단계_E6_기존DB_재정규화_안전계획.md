# Computerzone 4단계 E-6 — 기존 Firestore 제품 재정규화 계획 및 안전한 소규모 반영

## 이번 단계의 목표와 범위

- **패키지의 모든 경로는 다나와 크롤러 GitHub 저장소 루트 기준**입니다. `C:\computerzone` 같은 상위 폴더는 사용하지 않습니다.
- 웹 저장소에는 변경이 없습니다. E-5에 이미 넣은 정규화 소스 5개를 크롤러 내부에서 직접 불러옵니다.
- 향후 다나와 재크롤링은 기존 E-2/E-5 크롤러 경로에서 **똑같은 E-5 파서**를 사용하고, E-6은 **이미 저장된 기존 문서의 별도 재정규화**를 담당합니다.
- 다나와 홈페이지 접속 **없음**. Firestore **읽기 전용 preview**로 안전하게 실행할 수 있습니다.
- 이 패키지로 운영 DB에 값을 실제 반영한 것은 아닙니다. 실제 DB의 정규화 후보·검토 건수는 사용자 PC에서 실행해야 알 수 있습니다.

## ZIP 설치 위치

`danawa-crawler` 프로젝트 루트에 **ZIP 자체를 풀어주세요.** 다음 파일만 추가합니다.

```text
[사용 중인 danawa-crawler 저장소 루트]
├─ src/catalog-normalization/                 # 기존 E-5 파서: 이번 ZIP에서 변경하지 않음
├─ scripts/step4/
│  ├─ e6-backfill-core.cjs                    # 새 파일
│  └─ e6-firestore-backfill.cjs              # 새 파일
├─ tests/step4-e6-backfill.test.cjs          # 새 파일
├─ reports/.gitignore                        # 새 파일: 실행 결과를 Git에서 제외
└─ README_4단계_E6_기존DB_재정규화_안전계획.md
```

다른 PC에서 크롤러가 웹 프로젝트의 안쪽/바깥쪽 어디에 있든 정상 동작합니다. `COMPUTERZONE_APP_DIR`을 설정하지 않습니다.

`reports/step4/*`는 **로컬 전용 보고서**입니다. 제품 문서 ID와 정규화 이전·이후 필드를 포함하므로 GitHub에 올리면 안 됩니다. `reports/.gitignore`가 보고서 추적을 막습니다. 기존 `.env`, `serviceAccountKey.json` 등 인증 파일도 커밋 금지입니다.

## 1. 오프라인 테스트

크롤러 폴더 내에서:

```powershell
node --test tests/step4-e6-backfill.test.cjs
npx tsc --noEmit -p tsconfig.step4-safe.json
```

E-6은 새 TypeScript가 아닌 **Node.js CommonJS** 스크립트입니다. `typescript`, `ts-node`, `firebase-admin`, `dotenv`은 기존 크롤러 의존성을 사용합니다.

## 2. 실제 DB: 작은 표본 읽기만 하기 (권장 첫 실행)

현재 크롤러의 Firebase 인증이 필요합니다. 프로젝트 ID가 맞는지 확인한 뒤 실행합니다.

```powershell
$env:FIREBASE_PROJECT_ID = 'computerzone-176e4'
node scripts/step4/e6-firestore-backfill.cjs --mode preview
```

기본적으로 8개 카테고리 각 25건, 최대 200건을 읽습니다. **Firestore 쓰기/삭제 0건, 다나와 웹 접속 0건.**

로컬에서 실행할 때만 생성되는 보고서 폴더:

```text
reports/step4/e6-<생성시각>/
  summary.json           # 집계만: 카테고리별 갱신·검토·미변경, 규격 충족률, 검토 이유
  plan.jsonl             # 갱신 예정 제품의 문서 경로와 이전·이후 규격 (민감한 운영자료: Git 제외)
```

`summary.json`은 현재 DB 규격 필드의 누락/충족 현황과 안전 갱신 후보를 판단하는 용도입니다. **실제 8개 부품으로 최종 PASS 되는지는 별도 문제입니다.**

## 3. 전체 5,536건(현재 DB 수량에 따라 달라짐) 읽기 전용 감사

작은 표본 결과에 오류가 없다면:

```powershell
node scripts/step4/e6-firestore-backfill.cjs --mode preview --full --confirm-full-read FULL_SCAN
```

- Firestore 읽기 약 5,536건 이상 발생 가능 (요금 정책에 따름).
- 개별 문서에 대해 `update / review / unchanged` 판정.
- 자동 정규화는 기존 `specsData`와 원문의 출처가 재현될 수 있는 경우만 허용.
- 기존 `specsOverrides`는 읽기만 하고 수정하지 않음.
- `catalogScreening`의 적격성 상태가 달라지면 `review` 처리.
- 기존 제조사·수동 근거 또는 추가 메타데이터가 있으면 `review` 처리.
- **'갱신 후보'는 운영 DB에 쓴다는 의미가 아닙니다.** 계획만 생성.

전체 감사 후 `summary.json`을 검토하여 `reviewReasons`, `action`, `categories[*].fields` 결과를 확인해야 합니다. 원본 또는 인증 정보는 공유하지 마세요.

## 4. 실제 반영 모드 — 지금 실행하지 마세요

**반드시 전체 보고서를 검토하고, 실제 복구 가능한 Firestore 백업을 먼저 확보한 다음** 별도로 판단해야 합니다.

스크립트에는 아래와 같은 별도 보호 장치가 있습니다.

1. **전체 실DB** 계획 파일만 허용합니다. 표본/가상 fixture 계획으로 DB 변경 불가.
2. 보고서 SHA-256과 현재 크롤러 정규화 소스 5개의 SHA-256이 일치해야 합니다.
3. 24시간 이내 생성된 계획만 허용합니다.
4. `preflight`에서 현재 문서의 규격·가격·ID·수동 정정 및 Firestore `updateTime`이 바뀌지 않았는지 재검사합니다.
5. `pilot`은 카테고리별 최대 1건, 총 최대 8건만 변경합니다.
6. `verify-pilot`을 통과해야만 전체 `apply` 실행이 가능합니다.
7. 실제 쓰기마다 트랜잭션에서 다시 확인하고, **`specsData`, `specsEvidence`, `catalogScreening`, `specsMeta` 네 개 최상위 필드만** 갱신합니다.
8. `specsOverrides`, 제품 가격, 원문, URL, 이미지, 기존 문서 ID는 갱신하지 않습니다. 문서 삭제·전체 `set()`도 하지 않습니다.
9. 변경 중 충돌이 나면 해당 트랜잭션을 중단합니다. 앞서 성공한 묶음은 그대로 있으므로 진행 기록으로 확인하고 재진단해야 합니다.
10. `--confirm-project`, `--confirm-write` 및 **실재하는 관리형 백업 리소스 이름**의 명시적 전달 없이는 쓰기 동작을 막습니다. 백업 문자열의 형식만 검사하므로 **실제 백업의 존재·복원 가능성은 운영자가 먼저 확인해야 합니다.**

향후 별도 승인 후 진행할 때의 순서는 `preview --full` → 보고서 검토/백업 → `preflight` → `pilot` → `verify-pilot` → `preflight` → `apply` → 실제 호환성 재감사입니다.

**현재는 어떤 `pilot`/`apply` 명령도 실행할 필요가 없습니다.** 프로젝트가 무료 요금제로 관리형 백업을 제공하지 않는다면 백업을 가장한 임의 문자열을 입력하지 마세요. 백업 방식을 먼저 재설계해야 합니다.

## 5. E-5 자동 크롤링과의 관계

크롤러 본래의 `src/firebase-utils.ts`와 `src/normalization-bridge.ts`는 건드리지 않습니다. **향후 재크롤링 시 E-5 파서 자동 분배 기능은 그대로 유지**됩니다.

E-6은 기존 DB 정리만을 위해 동일한 `src/catalog-normalization/crawler-normalization-pipeline.ts`를 직접 호출합니다. 웹 저장소에도 E-5 동일 소스가 있으므로, 두 저장소의 정규화 로직이 달라질 이유가 없습니다. E-5의 5개 소스를 나중에 수정할 경우에는 두 저장소를 같은 내용으로 커밋해야 합니다.

### 이번 패키지 검증 범위

- 오프라인 순수 로직 및 fixture 실행 테스트 **15개 통과**
- `node --check` 통과
- **미실시**: 사용자 운영 Firestore 전체 읽기·쓰기, 다나와 접속, 사용자 PC 전체 TypeScript 빌드
