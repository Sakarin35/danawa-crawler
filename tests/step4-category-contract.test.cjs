const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '..')
const read = (p) => fs.readFileSync(path.join(root,'src',p), 'utf8')

test('Firestore 정규 카테고리 타입은 8개다', () => {
  const src=read('types.ts')
  const declaration=src.match(/export\s+type\s+ComponentType\s*=([^\r\n]+)/)
  assert.ok(declaration)
  const keys=[...declaration[1].matchAll(/["']([^"']+)["']/g)].map(x=>x[1]).sort()
  assert.deepEqual(keys, ['Case','Cooler','Cpu','M.B','Memory','Power','SSD','Vga'].sort())
})
test('다나와 URL 매핑은 Firestore 정규 카테고리만 사용한다', () => {
  const src=read('config.ts')
  const block=src.slice(src.indexOf('export const CATEGORY_URLS'))
  const keys=[...block.matchAll(/^\s*(?:([A-Z][\w]*)|["'](M\.B)["'])\s*:/gm)].map(x=>x[1] || x[2]).sort()
  assert.deepEqual(keys, ['Case','Cooler','Cpu','M.B','Memory','Power','SSD','Vga'].sort())
})
test('크롤러에서 삭제 API를 호출하거나 구현하지 않는다',()=>{
  assert.doesNotMatch(read('crawler.ts'), /clearFirebaseCollection/)
  assert.doesNotMatch(read('firebase-utils.ts'), /clearFirebaseCollection|\.delete\(/)
})
