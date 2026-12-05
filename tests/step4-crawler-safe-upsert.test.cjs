const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const Module = require('node:module')

const root=path.resolve(__dirname,'..')
function loadTs(file){
  const source=fs.readFileSync(path.join(root,'src',file+'.ts'),'utf8')
  const compiled=ts.transpileModule(source,{fileName:file+'.ts',compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020},reportDiagnostics:true})
  assert.equal((compiled.diagnostics||[]).filter(e=>e.category===ts.DiagnosticCategory.Error).length,0)
  const m={exports:{}}
  new Function('module','exports','require','__dirname',compiled.outputText)(m,m.exports,require,path.join(root,'src'))
  return m.exports
}
const {safeUpsertProduct,legacyDocumentId}=loadTs('safe-upsert-core')
const sample=(name='ASUS RTX 5070 테스트')=>({
  id:'Vga-unstable-timestamp',name,price:499000,category:'Vga',
  specs:'보조전원: 8핀 x1',description:'RTX 5070',
  image:'https://example.com/image.png',url:'https://prod.danawa.com/info/?pcode=12345678',
  createdAt:new Date(),
})
const normalize=(cat,source,existing,when)=>({action:'update',reason:'normalizer ran',fields:{
  specsData:{gpuAuxConnectors:[{type:'PCIE_8',count:1}]},
  specsEvidence:{},catalogScreening:{status:'candidate'},specsMeta:{parserVersion:'test'},
}})
function fakeDb(documents={}) {
  const data=new Map(Object.entries(documents))
  const writes=[]
  const items={
    doc:(id)=>({id,kind:'doc'}),
    where:(name,op,value)=>({kind:'query',name,op,value,limit:()=>({kind:'query',name,op,value})}),
  }
  const db={
    collection:()=>({doc:()=>({collection:()=>items})}),
    runTransaction:async (fn)=>{
      const ops=[]
      const snap=(id)=>({exists:data.has(id),id,ref:{kind:'doc',id},data:()=>structuredClone(data.get(id))})
      const tx={
        get:async(ref)=>ref.kind==='doc'?snap(ref.id):({docs:[...data.entries()].filter(([,v])=>v[ref.name]===ref.value).slice(0,2).map(([id])=>snap(id))}),
        create:(ref,fields)=>ops.push({type:'create',id:ref.id,fields}),
        update:(ref,fields)=>ops.push({type:'update',id:ref.id,fields}),
      }
      const r=await fn(tx)
      for(const op of ops){
        writes.push(op)
        if(op.type==='create')data.set(op.id,structuredClone(op.fields))
        else data.set(op.id,{...data.get(op.id),...structuredClone(op.fields)})
      }
      return r
    },
  }
  return {db,writes,data}
}
const run=(environment,component=sample(),mode='dry-run',prepare=normalize)=>safeUpsertProduct({
  db:environment.db,component,prepare,mode,extractedAt:'2026-12-05T09:00:00.000Z',
})

test('기존 제품명으로 만들던 Firestore 문서 ID 유지',()=>{
  assert.equal(legacyDocumentId('ASUS  RTX. 5070 / 테스트'), 'ASUS_RTX__5070___테스트')
  assert.ok(Buffer.byteLength(legacyDocumentId('가'.repeat(800)),'utf8')<=1450)
})
test('기본 dry-run은 신규 문서 생성하지 않음',async()=>{
  const env=fakeDb()
  const r=await run(env)
  assert.equal(r.action,'would-create')
  assert.equal(env.writes.length,0)
})
test('실제 적용 모드에 신규 문서가 정규화 정보와 원본을 함께 생성',async()=>{
  const env=fakeDb()
  const r=await run(env,sample(),'apply')
  assert.equal(r.action,'created')
  assert.equal(env.writes.length,1)
  const x=env.writes[0].fields
  assert.equal(x.price,499000)
  assert.equal(x.id,legacyDocumentId(sample().name))
  assert.equal(x.specsData.gpuAuxConnectors[0].type,'PCIE_8')
  assert.ok(x.createdAt instanceof Date)
})
test('재크롤링은 기존 사용자가 수정한 수동값과 기타 필드를 보존',async()=>{
  const id=legacyDocumentId(sample().name)
  const env=fakeDb({[id]:{...sample(),id,specsOverrides:{gpuThicknessSlots:3},priority:100,createdAt:'OLDDATE',price:450000}})
  const r=await run(env,sample(),'apply')
  assert.equal(r.action,'updated')
  const updated=env.data.get(id)
  assert.equal(updated.price,499000)
  assert.deepEqual(updated.specsOverrides,{gpuThicknessSlots:3})
  assert.equal(updated.priority,100)
  assert.equal(updated.createdAt,'OLDDATE')
})
test('예전 자동 추출 값이 없으면 specsData를 통째 교체',async()=>{
  const id=legacyDocumentId(sample().name)
  const env=fakeDb({[id]:{...sample(),id,specsData:{oldStaleField:5}}})
  await run(env,sample(),'apply')
  assert.equal(env.data.get(id).specsData.oldStaleField,undefined)
})
test('사람이 수동 작성한 데이터 충돌은 review이며 쓰기 없음',async()=>{
  const id=legacyDocumentId(sample().name)
  const env=fakeDb({[id]:{...sample(),id,specsData:{verified:5}}})
  const r=await run(env,sample(),'apply',()=>({action:'review',reason:'manual conflict'}))
  assert.equal(r.action,'review')
  assert.equal(env.writes.length,0)
})
test('같은 문서 ID에 서로 다른 다나와 pcode는 덮어쓰기 거부',async()=>{
  const id=legacyDocumentId(sample().name)
  const env=fakeDb({[id]:{...sample(),id,url:'https://prod.danawa.com/info/?pcode=87654321'}})
  const r=await run(env,sample(),'apply')
  assert.equal(r.action,'review')
  assert.equal(env.writes.length,0)
})
test('제품명이 바뀌었지만 URL이 같다면 옛 문서 ID에 갱신',async()=>{
  const oldId='오래된_제품명'
  const env=fakeDb({[oldId]:{...sample('오래된 제품명'),id:oldId}})
  const r=await run(env,sample('새로운 제품명'),'apply')
  assert.equal(r.action,'updated')
  assert.equal(r.documentId,oldId)
  assert.equal(env.data.has(legacyDocumentId('새로운 제품명')),false)
})
test('같은 URL에 기존 문서 여러 개가 있으면 덮어쓰기 거부',async()=>{
  const env=fakeDb({a:{...sample(),id:'a'},b:{...sample(),id:'b'}})
  const r=await run(env,sample('신규 이름'),'apply')
  assert.equal(r.action,'review')
  assert.equal(env.writes.length,0)
})
test('원본 규격 누락/가격 0은 기존 문서를 손대지 않음',async()=>{
  const env=fakeDb()
  const r=await run(env,{...sample(),specs:'',price:0},'apply')
  assert.equal(r.action,'review')
  assert.equal(env.writes.length,0)
})
test('정규화 값과 원문 동일일 때는 Firestore 중복 쓰기를 하지 않음',async()=>{
  const id=legacyDocumentId(sample().name)
  const env=fakeDb({[id]:{...sample(),id}})
  const r=await run(env,sample(),'apply',()=>({action:'unchanged',reason:'same'}))
  assert.equal(r.action,'unchanged')
  assert.equal(env.writes.length,0)
})
test('이미지만 변경되면 구조화 규격에는 손대지 않음',async()=>{
  const id=legacyDocumentId(sample().name)
  const env=fakeDb({[id]:{...sample(),id,specsData:{manualValue:1}}})
  const r=await run(env,{...sample(),image:'https://example.com/changed.png'},'apply',()=>({action:'unchanged',reason:'same'}))
  assert.equal(r.action,'updated')
  assert.deepEqual(env.data.get(id).specsData,{manualValue:1})
})
test('firebase-utils 소스에는 삭제·전체 set이 없고 apply 보호장치가 있음',()=>{
  const code=fs.readFileSync(path.join(root,'src','firebase-utils.ts'),'utf8')
  const crawler=fs.readFileSync(path.join(root,'src','crawler.ts'),'utf8')
  assert.doesNotMatch(code,/\.delete\(|clearFirebaseCollection|\.set\(/)
  assert.doesNotMatch(crawler,/clearFirebaseCollection/)
  assert.match(code,/CRAWLER_APPLY_PROJECT/)
  assert.match(code,/prepareFromComputerzone/)
})

test('기존 excluded 제품은 새 파서가 candidate로 바꾸더라도 자동 승격 금지',async()=>{
  const id=legacyDocumentId(sample().name)
  const env=fakeDb({[id]:{...sample(),id,catalogScreening:{status:'excluded',autoRecommendationCandidate:false}}})
  const r=await run(env,sample(),'apply')
  assert.equal(r.action,'review')
  assert.equal(env.writes.length,0)
})
