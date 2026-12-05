const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const ts=require('typescript')
const root=path.resolve(__dirname,'..')
const cache=new Map()
function load(name){
  const file=path.resolve(root,'src',name+'.ts')
  if(!file.startsWith(path.resolve(root,'src')+path.sep))throw new Error('path outside crawler src')
  if(cache.has(file))return cache.get(file).exports
  const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{
    fileName:file,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}
  }).outputText
  const m={exports:{}};cache.set(file,m)
  new Function('module','exports','require',code)(m,m.exports, id=>{
    if(!id.startsWith('./'))throw new Error('external require blocked: '+id)
    const target=path.resolve(path.dirname(file),id)
    return load(path.relative(path.join(root,'src'),target).replaceAll('\\','/'))
  })
  return m.exports
}

const iso='2026-12-05T00:00:00.000Z'
test('웹앱의 로컬 경로 없이 크롤러 자체 정규화 파서를 사용한다',()=>{
  const old=process.env.COMPUTERZONE_APP_DIR
  process.env.COMPUTERZONE_APP_DIR='X:\\intentionally-missing\\web-app'
  try {
    const prep=load('normalization-bridge').prepareFromComputerzone()
    const result=prep('power',{name:'POWER TEST',price:120000,specs:'독립 GPU 전원 케이블 전체 목록: PCIe 8핀 x2'},null,iso)
    assert.equal(result.action,'update')
    assert.equal(result.fields.specsMeta.parserVersion,'step4e3-extract-v2')
    assert.deepEqual(result.fields.specsData.psuGpuConnectors,[{type:'PCIE_8',count:2}])
  } finally {if(old===undefined) delete process.env.COMPUTERZONE_APP_DIR;else process.env.COMPUTERZONE_APP_DIR=old}
})
test('앱 경로 환경변수 없이도 로컬 파서로 M.2 정보를 정규화한다',()=>{
  delete process.env.COMPUTERZONE_APP_DIR
  const prep=load('normalization-bridge').prepareFromLocalCatalog()
  const result=prep('mb',{name:'B850 TEST',price:200000,specs:'AM5 DDR5 M-ATX M.2 전체 슬롯 사양: M2_1=NVMe 2280; 총 1개'},null,iso)
  assert.equal(result.action,'update')
  assert.equal(result.fields.specsMeta.parserVersion,'step4e3-extract-v2')
  assert.deepEqual(result.fields.specsData.m2SlotCapabilities,[{supportedProtocols:['NVMe'],supportedLengthsMm:[80]}])
})
test('브리지에는 다른 프로젝트 경로 탐색이나 동적 코드 실행이 없다',()=>{
  const content=fs.readFileSync(path.join(root,'src','normalization-bridge.ts'),'utf8')
  assert.doesNotMatch(content,/process\.env\.COMPUTERZONE_APP_DIR|new Function|readFileSync|path\.resolve/)
  assert.match(content,/\.\/catalog-normalization\/crawler-normalization-pipeline/)
})
test('크롤러가 필요로 하는 정규화 소스 다섯 개가 모두 자체 저장소에 있다',()=>{
  for (const name of ['component-normalization','step3-candidate-screening','component-specs-schema','crawler-spec-enrichment','crawler-normalization-pipeline']) {
    assert.ok(fs.existsSync(path.join(root,'src','catalog-normalization',name+'.ts')),name)
  }
})
