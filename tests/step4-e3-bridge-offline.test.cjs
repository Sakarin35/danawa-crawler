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
function fakeDb(){
  const writes=[]
  const doc=id=>({kind:'doc',id})
  const items={doc,where:()=>({limit:()=>({kind:'query'})})}
  const tx={get:async(ref)=>ref.kind==='query'?{docs:[]}:{exists:false,id:ref.id},
    update:()=>writes.push('update'),create:()=>writes.push('create')}
  const db={collection:()=>({doc:()=>({collection:()=>items})}),runTransaction:fn=>fn(tx)}
  return {db,writes}
}
test('독립 저장소의 E-3 파서가 브리지에서 호출된다',()=>{
  const prep=load('normalization-bridge').prepareFromLocalCatalog()
  const result=prep('power',{name:'TEST',price:150000,specs:'독립 GPU 전원 케이블 전체 목록: PCIe 8핀 x2'},null,iso)
  assert.equal(result.action,'update')
  assert.deepEqual(result.fields.specsData.psuGpuConnectors,[{type:'PCIE_8',count:2}])
})
test('실제 앱 경로 없이 dry-run은 Firestore 쓰기가 0건',async()=>{
  const prep=load('normalization-bridge').prepareFromLocalCatalog()
  const {safeUpsertProduct}=load('safe-upsert-core')
  const {db,writes}=fakeDb()
  const result=await safeUpsertProduct({db,mode:'dry-run',prepare:prep,extractedAt:iso,
    component:{category:'Power',name:'POWER TEST',price:150000,
      specs:'독립 GPU 전원 케이블 전체 목록: PCIe 8핀 x2',description:'',image:'',
      url:'https://prod.danawa.com/info/?pcode=12345678'}})
  assert.equal(result.action,'would-create')
  assert.deepEqual(writes,[])
})
