const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const root=path.resolve(__dirname,'..')
const crawler=fs.readFileSync(path.join(root,'src','crawler.ts'),'utf8')
const entry=fs.readFileSync(path.join(root,'src','index.ts'),'utf8')
const cfg=fs.readFileSync(path.join(root,'src','config.ts'),'utf8')
test('주 크롤러가 Firebase 연결이나 정규화 모듈을 요구하지 않는다',()=>{
  for(const s of [crawler,entry]){assert.doesNotMatch(s,/firebase-utils|safe-upsert-core|initFirebase|saveComponentData|serviceAccountKey|prepareFromComputerzone/)}
  assert.match(crawler,/RawCrawlStore/)
})
test('PNG HTML 생성은 선택적으로만 수행한다',()=>{
  assert.match(crawler,/CRAWLER_DEBUG_MEDIA === "true"/)
  assert.match(crawler,/if \(!DEBUG_MEDIA\) return/)
  assert.match(crawler,/if \(DEBUG_MEDIA\) fs\.mkdirSync/)
})
test('상품 단위 영구 저장과 재개 기능이 있고 MAX_PAGES 환경 설정을 반영한다',()=>{
  assert.match(crawler,/store\.appendProduct\(componentData\)/)
  assert.match(crawler,/store\.hasProduct\(category, product\.url\)/)
  assert.match(cfg,/process\.env\.MAX_PAGES/)
})
