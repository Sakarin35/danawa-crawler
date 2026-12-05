# 다나와 크롤러 (배경 제거 포함)

PC 부품 정보를 다나와에서 크롤링하고 배경 제거까지 수행하여 Firebase에 저장하는 도구입니다.

## 설치 방법

1. 의존성 설치:
\`\`\`bash
cd danawa-crawler
npm install
\`\`\`

2. 환경 변수 설정:
`.env` 파일을 생성하고 Firebase 설정을 입력하세요.

3. Chrome 드라이버 설치:
Chrome 브라우저가 설치되어 있어야 합니다.

## 실행 방법

### 일반 크롤링 (배경 제거 없음)
\`\`\`bash
npm run crawl
\`\`\`

### 배경 제거 포함 크롤링
\`\`\`bash
npm run crawl-bg
\`\`\`

또는 환경 변수로 직접 설정:
\`\`\`bash
ENABLE_BG_REMOVAL=true npm start
\`\`\`

## 배경 제거 기능

- **라이브러리**: @imgly/background-removal (순수 JavaScript)
- **모델**: small, medium, large 중 선택 가능
- **로컬 처리**: 인터넷 연결 없이도 작동
- **무료**: API 키나 비용 없음
- **자동 타임아웃**: 45초 후 자동 중단

### 배경 제거 설정

\`\`\`typescript
const bgOptions = {
  model: "medium",    // small, medium, large
  timeout: 45000,     // 45초 타임아웃
  quality: 0.9        // 품질 (0.1 ~ 1.0)
}
\`\`\`

## 출력 파일

### 일반 파일
- `debug/[날짜]/[카테고리].txt`: 카테고리별 제품 정보
- `debug/[카테고리]/`: 스크린샷 및 디버그 이미지

### 배경 제거 파일
- `debug/[카테고리]/[제품명]_nobg.png`: 배경 제거된 이미지
- Firebase에 원본/처리된 이미지 URL 모두 저장

## 성능 최적화

- 동시 처리 개수 제한 (메모리 절약)
- 자동 가비지 컬렉션
- 타임아웃 설정으로 무한 대기 방지
- 오류 발생 시에도 크롤링 계속 진행

## 주의사항

- 배경 제거는 CPU 집약적 작업입니다
- 메모리 사용량이 높을 수 있습니다
- 처리 시간이 일반 크롤링보다 오래 걸립니다
- 네트워크 상태에 따라 이미지 다운로드가 실패할 수 있습니다
