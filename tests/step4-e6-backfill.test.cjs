'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const cp=require('node:child_process')
const os=require('node:os')
const {CATEGORIES,OWN_FIELDS,digest,fingerprint,plannedRow,coverage,newAggregate,classifyLive,gateWrite}=require('../scripts/step4/e6-backfill-core.cjs')
const at='2026-12-05T12:34:00.000Z'
const ts={seconds:1796474040,nanoseconds:0}
const existing={id:'P_001',name:'Sample GPU',price:450000,specs:'보조전원: 8핀 x2',description:'old',url:'https://prod.danawa.com/info/?pcode=12345',category:'Vga',specsOverrides:{gpuLengthMm:250},specsData:{gpuLengthMm:250},catalogScreening:{status:'candidate',autoRecommendationCandidate:true,reasons:[]},specsMeta:{parserVersion:'old'}}
const payload={specsData:{gpuLengthMm:250,gpuRequiresAuxPower:true,gpuAuxConnectors:[{type:'PCIE_8',count:2}]},specsEvidence:{gpuAuxConnectors:{excerpt:'보조전원: 8핀 x2',origin:'crawler-specs'}},catalogScreening:{status:'candidate',autoRecommendationCandidate:true,reasons:[]},specsMeta:{schemaVersion:1,parserVersion:'step4e3-extract-v2',source:'original-specs',extractedAt:at}}
const prepare=()=>({action:'update',fields:payload,reason:'test'})
test('8개 Firestore 카테고리와 정규화 경로 계약',()=>{
 assert.deepEqual(CATEGORIES,['Cpu','M.B','Memory','Vga','SSD','Power','Case','Cooler'])
})
test('갱신 후보는 원본/수동 정정값을 건드리지 않는 4개 자동 필드만 갖는다',()=>{
 const row=plannedRow('Vga','P_001',existing,ts,prepare,at)
 assert.equal(row.status,'update')
 assert.deepEqual(Object.keys(row.after).sort(),[...OWN_FIELDS].sort())
 assert.ok(!Object.hasOwn(row.after,'specsOverrides'))
 assert.ok(!Object.hasOwn(row.after,'price'))
 assert.ok(!Object.hasOwn(row.after,'url'))
 assert.equal(row.docPath,'crawled_components/Vga/items/P_001')
})
test('기존 excluded 상품의 추천 자동 승격은 review',()=>{
 const orig={...existing,catalogScreening:{status:'excluded',autoRecommendationCandidate:false,reasons:[]}}
 assert.equal(plannedRow('Vga','P_001',orig,ts,prepare,at).status,'review')
})
test('candidate에서 unverified 상태 변경도 review',()=>{
 const newPrep=()=>({action:'update',fields:{...payload,catalogScreening:{status:'unverified',autoRecommendationCandidate:false,reasons:['missing']}}})
 assert.equal(plannedRow('Vga','P_001',existing,ts,newPrep,at).status,'review')
})
test('수동/제조사 근거가 들어간 기존 specsEvidence는 덮어쓰지 않는다',()=>{
 const orig={...existing,specsEvidence:{gpuAuxConnectors:{origin:'manufacturer-specs',excerpt:'검증된 사양'}}}
 assert.equal(plannedRow('Vga','P_001',orig,ts,prepare,at).status,'review')
})
test('기존 자동 메타데이터의 알 수 없는 필드도 보존 위해 review',()=>{
 const orig={...existing,specsMeta:{parserVersion:'old',reviewedBy:'admin'}}
 assert.equal(plannedRow('Vga','P_001',orig,ts,prepare,at).status,'review')
})
test('동일 상태이더라도 소스 규격이 부족하면 검토',()=>{
 const nope=()=>({action:'review',reason:'원문 부족'})
 assert.equal(plannedRow('Vga','P_001',existing,ts,nope,at).status,'review')
})
test('문서 id 필드와 경로 id 불일치시 처리 차단',()=>{
 assert.equal(plannedRow('Vga','OTHER',existing,ts,prepare,at).status,'review')
})
test('정규화 결과에 필수 맵이 없으면 review',()=>{
 const nope=()=>({action:'update',fields:{specsData: {},catalogScreening:payload.catalogScreening}})
 assert.equal(plannedRow('Vga','P_001',existing,ts,nope,at).status,'review')
})
test('Firestore snapshot 원본/반영/오염/누락을 구분',()=>{
 const row=plannedRow('Vga','P_001',existing,ts,prepare,at)
 assert.equal(classifyLive(row,{exists:true,updateTime:ts,data:()=>existing}),'original')
 assert.equal(classifyLive(row,{exists:true,updateTime:ts,data:()=>({...existing,...payload})}),'applied')
 assert.equal(classifyLive(row,{exists:true,updateTime:ts,data:()=>({...existing,price:1234})}),'stale')
 assert.equal(classifyLive(row,{exists:true,updateTime:{seconds:ts.seconds+1,nanoseconds:0},data:()=>existing}),'stale')
 assert.equal(classifyLive(row,{exists:false}),'missing')
})
test('가격/수동 정정 변경도 fingerprint가 감지',()=>{
 assert.notEqual(fingerprint(existing),fingerprint({...existing,price:123}))
 assert.notEqual(fingerprint(existing),fingerprint({...existing,specsOverrides:{gpuLengthMm:300}}))
})
test('명시적인 백업 리소스와 모드별 이중 확인 없이는 쓰기 금지',()=>{
 for(const mode of ['pilot','apply'])assert.throws(()=>gateWrite(mode,{}))
 assert.throws(()=>gateWrite('apply',{confirmProject:'computerzone-176e4',confirmWrite:'WRITE_ALL',backupResource:'fake'}))
 assert.doesNotThrow(()=>gateWrite('pilot',{confirmProject:'computerzone-176e4',confirmWrite:'WRITE_PILOT',backupResource:'projects/computerzone-176e4/locations/asia-northeast3/backups/test123'}))
})
test('규격 충족률은 후보 제품만 집계',()=>{
 const a=newAggregate(); coverage(a,'Vga',existing,{...existing,...payload},true)
 assert.equal(a.Vga.eligible,1)
 assert.equal(a.Vga.fields.gpuAuxRequirements.newlyReady,1)
 coverage(a,'Vga',existing,{...existing,...payload},false)
 assert.equal(a.Vga.eligible,1)
})
test('크롤러 저장소 내부 TypeScript 5개를 참조하고 다른 PC 경로를 사용하지 않는다',()=>{
 const root=path.resolve(__dirname,'..')
 const source=fs.readFileSync(path.join(root,'scripts/step4/e6-firestore-backfill.cjs'),'utf8')
 assert.match(source,/src\/catalog-normalization/)
 assert.doesNotMatch(source,/COMPUTERZONE_APP_DIR|\\computerzone\\computerzone-app/)
 assert.doesNotMatch(source,/tx\.delete\s*\(|\.recursiveDelete\s*\(/)
})
test('fixture 모드가 Firebase 없이 지역 보고서를 생성하고 쓰기는 차단',()=>{
 const root=path.resolve(__dirname,'..'); const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'cz-e6-'))
 try{
  const file=path.join(tmp,'fixture.json'),out=path.join(tmp,'out')
  const fixture=[{category:'Vga',id:'P_001',data:existing,updateTime:ts}]
  fs.writeFileSync(file,JSON.stringify(fixture))
  const env={...process.env}
  const r=cp.spawnSync(process.execPath,['scripts/step4/e6-firestore-backfill.cjs','--mode','preview','--fixture',file,'--output-dir',out],{cwd:root,env,encoding:'utf8'})
  assert.equal(r.status,0,r.stderr+'\n'+r.stdout)
  const summary=JSON.parse(fs.readFileSync(path.join(out,'summary.json')))
  assert.equal(summary.mode,'fixture');assert.equal(summary.inspected,1)
  const r2=cp.spawnSync(process.execPath,['scripts/step4/e6-firestore-backfill.cjs','--mode','preflight','--plan',out],{cwd:root,env,encoding:'utf8'})
  assert.notEqual(r2.status,0)
  assert.match(r2.stderr,/전체 실DB 미리보기/)
 }finally{fs.rmSync(tmp,{recursive:true,force:true})}
})
