#!/usr/bin/env node
'use strict'
/**
 * Step4 E-6: offline / live preview + guarded historical backfill.
 * This belongs to danawa-crawler only, and loads ONLY its own normalization sources.
 * Default: read-only. All Firestore writes require explicit mode, fresh plan,
 * separate verified backup resource, full preflight, and pilot verification.
 */
const fs=require('node:fs')
const path=require('node:path')
const crypto=require('node:crypto')
const {CATEGORIES,OWN_FIELDS,digest,fingerprint,stamp,plannedRow,eligible,coverage,newAggregate,gateWrite,classifyLive}=require('./e6-backfill-core.cjs')
const ROOT=path.resolve(__dirname,'../..')
const PROJECT='computerzone-176e4'
const now=()=>new Date().toISOString()
function option(flag){const i=process.argv.indexOf(flag);if(i<0)return null;const val=process.argv[i+1];if(!val||val.startsWith('--'))throw new Error(`${flag} 뒤에 값이 필요합니다`);return val}
const has=flag=>process.argv.includes(flag)
const mode=option('--mode')||'preview'
function usage(){console.log(`\n컴퓨터존 E-6 기존 DB 재정규화 (크롤러 저장소 독립 실행)
  --mode preview [--full --confirm-full-read FULL_SCAN] [--sample-per-category 25]
                 [--fixture fixture.json] [--output-dir reports/step4/...] 
  --mode preflight --plan DIR
  --mode pilot --plan DIR --confirm-project ${PROJECT} --confirm-write WRITE_PILOT --backup-resource projects/.../backups/...
  --mode verify-pilot --plan DIR
  --mode apply --plan DIR --confirm-project ${PROJECT} --confirm-write WRITE_ALL --backup-resource projects/.../backups/...
기본 preview는 읽기 전용이며, 실제 다나와 사이트에 접속하지 않습니다.`)}
if(has('--help')){usage();process.exit(0)}
const FILES=['component-specs-schema.ts','component-normalization.ts','step3-candidate-screening.ts','crawler-normalization-pipeline.ts','crawler-spec-enrichment.ts']
const PARSER_DIR=path.join(ROOT,'src/catalog-normalization')
function parserSha(){return digest(FILES.map(name=>[name,crypto.createHash('sha256').update(fs.readFileSync(path.join(PARSER_DIR,name))).digest('hex')]))}
function loadPipeline(){
  // Only developer-owned TypeScript files from THIS Git repository, never another PC folder.
  require('ts-node').register({transpileOnly:true,compilerOptions:{module:'CommonJS',moduleResolution:'node'}})
  return require(path.join(PARSER_DIR,'crawler-normalization-pipeline.ts'))
}
function loadEnv(){
  const envfile=path.join(ROOT,'.env')
  if(fs.existsSync(envfile))require('dotenv').config({path:envfile})
  const envlocal=path.join(ROOT,'.env.local')
  if(fs.existsSync(envlocal))require('dotenv').config({path:envlocal,override:false})
}
async function dbClient(){
  loadEnv()
  if(process.env.FIRESTORE_EMULATOR_HOST)throw new Error('실DB 감사 중 에뮬레이터 환경변수 사용 차단')
  if(process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_PROJECT_ID!==PROJECT)throw new Error('FIREBASE_PROJECT_ID가 대상과 다릅니다')
  const admin=require('firebase-admin')
  if(!admin.apps.length){
    const serviceFile=path.join(ROOT,'serviceAccountKey.json')
    if(fs.existsSync(serviceFile)&&JSON.parse(fs.readFileSync(serviceFile,'utf8')).project_id!==PROJECT)throw new Error('서비스 계정 프로젝트 ID 불일치')
    const credential=fs.existsSync(serviceFile)
      ? admin.credential.cert(JSON.parse(fs.readFileSync(serviceFile,'utf8')))
      : process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY
        ? admin.credential.cert({projectId:PROJECT,clientEmail:process.env.FIREBASE_CLIENT_EMAIL,privateKey:process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g,'\n')})
        : admin.credential.applicationDefault()
    admin.initializeApp({projectId:PROJECT,credential})
  }
  if(admin.app().options.projectId!==PROJECT)throw new Error('Firebase 프로젝트 ID 불일치')
  const db=admin.firestore()
  if(db.projectId&&db.projectId!==PROJECT)throw new Error('Firestore 프로젝트 ID 불일치')
  if(db.databaseId&&db.databaseId!=='(default)')throw new Error('기본 Firestore 데이터베이스가 아닙니다')
  return {db,admin}
}
const REPORT_BASE=path.join(ROOT,'reports','step4')
function defaultOut(){return path.join(REPORT_BASE,'e6-'+new Date().toISOString().replace(/[:.]/g,'-'))}
function mkNewDir(dir){if(fs.existsSync(dir))throw new Error('보고서 폴더가 이미 존재합니다. --output-dir을 다른 이름으로 지정하세요');fs.mkdirSync(dir,{recursive:true})}
function atomicWrite(file,data){fs.writeFileSync(file+'.tmp',data);fs.renameSync(file+'.tmp',file)}
function reportObject(full){return {format:'cz-e6-read-only-preview-v1',projectId:PROJECT,mode:full?'full':'sample',generatedAt:now(),parserSha:parserSha(),inspected:0,action:{update:0,review:0,unchanged:0},reviewReasons:{},categories:newAggregate(),notes:['기존 DB의 read-only 계획입니다. 원문 또는 수동 정정값은 변경하지 않습니다.','PASS 검증 결과가 아니라 필드 준비도입니다.','계획 JSONL은 문서 ID와 기존/신규 정규화 필드를 포함하므로 Git에 커밋하지 마세요.']}}
function runRow(report,lines,pipeline,category,docId,data,updateTime){
  report.inspected++
  report.categories[category].scanned++
  const computed=plannedRow(category,docId,data,updateTime,pipeline.prepareCrawledPartUpdate,report.generatedAt)
  report.action[computed.status]++
  report.categories[category].status[computed.status]++
  if(computed.status==='review'){
    const key=computed.reason.split('(')[0].slice(0,105)
    report.reviewReasons[key]=(report.reviewReasons[key]||0)+1
  }
  if(computed.status==='update')lines.push(JSON.stringify(computed))
  coverage(report.categories,category,data,
    computed.status==='update'?{...data,...computed.after}:data,eligible(data))
}
async function preview(){
  const full=has('--full'),fixture=option('--fixture')
  if(full&&option('--confirm-full-read')!=='FULL_SCAN')throw new Error('전체 조회는 --full --confirm-full-read FULL_SCAN이 필요합니다')
  if(full&&fixture)throw new Error('fixture와 전체 실DB 조회를 같이 사용할 수 없습니다')
  const sample=Number(option('--sample-per-category')||25)
  if(!Number.isSafeInteger(sample)||sample<1||sample>100)throw new Error('표본은 1~100개 범위')
  const pipeline=loadPipeline(),out=path.resolve(ROOT,option('--output-dir')||defaultOut())
  const report=reportObject(full),lines=[]
  if(fixture){
    report.mode='fixture'
    const input=JSON.parse(fs.readFileSync(path.resolve(ROOT,fixture),'utf8'))
    if(!Array.isArray(input))throw new Error('fixture는 배열이어야 합니다')
    for(const row of input){if(!CATEGORIES.includes(row.category))throw new Error('fixture 카테고리 오류');runRow(report,lines,pipeline,row.category,row.id,row.data,row.updateTime)}
  }else{
    const {db,admin}=await dbClient()
    for(const category of CATEGORIES){
      let last=null,nread=0
      do{
        const limit=Math.min(100,full?100:sample-nread)
        if(limit<=0)break
        let query=db.collection('crawled_components').doc(category).collection('items')
          .orderBy(admin.firestore.FieldPath.documentId())
          .select('id','name','price','specs','description','url','category','specsData','specsOverrides','catalogScreening','specsMeta','specsEvidence')
          .limit(limit)
        if(last)query=query.startAfter(last)
        const snap=await query.get()
        if(snap.empty)break
        for(const doc of snap.docs)runRow(report,lines,pipeline,category,doc.id,doc.data(),doc.updateTime)
        nread+=snap.size
        last=snap.docs[snap.docs.length-1]
        if(snap.size<limit)break
      }while(full||nread<sample)
      console.log(`${category}: ${nread}건 확인`)
      if(report.inspected>20000)throw new Error('안전 최대 스캔 2만건 초과')
    }
  }
  const planText=lines.length?lines.join('\n')+'\n':''
  report.planSha256=crypto.createHash('sha256').update(planText).digest('hex')
  report.planRows=lines.length
  report.samplePerCategory=report.mode==='sample'?sample:null
  mkNewDir(out)
  atomicWrite(path.join(out,'plan.jsonl'),planText)
  atomicWrite(path.join(out,'summary.json'),JSON.stringify(report,null,2))
  console.log(`\n읽기 전용 ${report.mode}: 총 ${report.inspected}건, 갱신 후보 ${report.action.update}, 검토 ${report.action.review}, 변경 없음 ${report.action.unchanged}`)
  console.table(report.reviewReasons)
  console.table(Object.entries(report.categories).flatMap(([category,c])=>Object.entries(c.fields).map(([field,v])=>({category,field,eligible:c.eligible,readyBefore:v.before,readyAfter:v.after,newlyReady:v.newlyReady}))))
  console.log('보고서:',out)
  console.log('Firestore 쓰기/삭제 0회. 보고서와 계획은 로컬 파일이며 Git에서 제외해야 합니다.')
  if(report.mode==='fixture')console.log('fixture 결과로는 실제 DB 쓰기가 허용되지 않습니다.')
}
function loadPlan(dir){
  const summary=JSON.parse(fs.readFileSync(path.join(dir,'summary.json'),'utf8'))
  const raw=fs.readFileSync(path.join(dir,'plan.jsonl'),'utf8')
  if(summary.format!=='cz-e6-read-only-preview-v1'||summary.projectId!==PROJECT||summary.mode!=='full')throw new Error('전체 실DB 미리보기로 생성한 계획만 쓰기 가능')
  if(parserSha()!==summary.parserSha)throw new Error('파서가 계획 생성 후 바뀌었습니다. 미리보기부터 다시 실행하세요')
  const age=Date.now()-Date.parse(summary.generatedAt)
  if(!Number.isFinite(age)||age<0||age>24*60*60*1000)throw new Error('계획은 24시간 이내 새로 생성해야 합니다')
  if(crypto.createHash('sha256').update(raw).digest('hex')!==summary.planSha256)throw new Error('계획 내용 해시 불일치')
  const rows=raw.split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line))
  if(rows.length!==summary.planRows||summary.action.update!==rows.length)throw new Error('계획 행 개수 불일치')
  const ids=new Set()
  for(const row of rows){
    const parts=typeof row.docPath==='string'?row.docPath.split('/'):[]
    if(!CATEGORIES.includes(row.category)||parts.length!==4||parts[0]!=='crawled_components'||parts[1]!==row.category||parts[2]!=='items'||!parts[3]||ids.has(row.docPath))throw new Error('계획 문서 경로/중복 오류')
    if(!row.beforeHash||!row.afterHash||!Array.isArray(row.updateTime)||!row.after||Object.keys(row.after).length!==OWN_FIELDS.length||OWN_FIELDS.some(k=>!Object.hasOwn(row.after,k)))throw new Error('계획 필드 불일치')
    ids.add(row.docPath)
  }
  return {summary,rows}
}
function selectPilot(rows){const taken=new Set(),out=[];for(const cat of CATEGORIES){const row=rows.find(r=>r.category===cat);if(row&&!taken.has(row.docPath)){out.push(row);taken.add(row.docPath)}}return out.slice(0,8)}
async function inspect(db,rows){
  const counts={original:0,applied:0,missing:0,stale:0}
  for(let i=0;i<rows.length;i+=50){
    const slice=rows.slice(i,i+50),refs=slice.map(r=>db.doc(r.docPath))
    const docs=await db.getAll(...refs)
    for(let j=0;j<slice.length;j++)counts[classifyLive(slice[j],docs[j])]++
    if((i+50)%1000===0)console.log(`사전 검증: ${Math.min(i+50,rows.length)}/${rows.length}`)
  }
  return counts
}
function statusFile(dir,name){return path.join(dir,name)}
function readReceipt(dir,name,hash){
  try{const o=JSON.parse(fs.readFileSync(statusFile(dir,name),'utf8'));return o.planSha256===hash?o:null}catch{return null}
}
function writeReceipt(dir,name,summary,data){atomicWrite(statusFile(dir,name),JSON.stringify({planSha256:summary.planSha256,...data},null,2))}
async function preflight(db,dir,plan){
  const result=await inspect(db,plan.rows)
  const ok=result.missing===0&&result.stale===0
  writeReceipt(dir,'preflight.json',plan.summary,{checkedAt:now(),ok,counts:result})
  console.log('사전 검증:',result)
  if(!ok)throw new Error('원본 변경/누락 문서가 있어 쓰기가 차단됩니다. 다시 preview를 실행하세요')
}
async function verifyPilot(db,dir,plan){
  const pilot=selectPilot(plan.rows)
  if(!pilot.length)throw new Error('갱신할 pilot 제품이 없습니다')
  const counts=await inspect(db,pilot)
  const ok=counts.applied===pilot.length
  writeReceipt(dir,'pilot-verified.json',plan.summary,{checkedAt:now(),ok,counts})
  console.log('파일럿 검증:',counts)
  if(!ok)throw new Error('파일럿 문서 중 반영되지 않은 제품이 있습니다')
}
function requireFreshReceipt(dir,filename,sha){const r=readReceipt(dir,filename,sha),age=r?Date.now()-Date.parse(r.checkedAt):NaN;if(!r?.ok||!Number.isFinite(age)||age<0||age>2*60*60*1000)throw new Error(`${filename} 성공 증빙이 없거나 2시간 경과`)}
async function writeRows(db,dir,plan,mode){
  const rows=mode==='pilot'?selectPilot(plan.rows):plan.rows
  let changed=0,skipped=0
  const logfile=statusFile(dir,mode+'-progress.jsonl')
  for(let i=0;i<rows.length;i+=10){
    const slice=rows.slice(i,i+10)
    const result=await db.runTransaction(async tx=>{
      const snapshots=[]
      for(const row of slice)snapshots.push(await tx.get(db.doc(row.docPath)))
      const statuses=snapshots.map((s,j)=>classifyLive(slice[j],s))
      const bad=statuses.findIndex(s=>s!=='original'&&s!=='applied')
      if(bad>=0)throw new Error(`${slice[bad].docPath}: ${statuses[bad]} - 갱신 중단`)
      let done=0
      for(let j=0;j<slice.length;j++)if(statuses[j]==='original'){
        tx.update(db.doc(slice[j].docPath),slice[j].after)
        done++
      }
      return {done,skipped:slice.length-done}
    })
    changed+=result.done;skipped+=result.skipped
    fs.appendFileSync(logfile,JSON.stringify({at:now(),checked:Math.min(i+slice.length,rows.length),done:result.done,skipped:result.skipped})+'\n')
    if(i%200===0||i+10>=rows.length)console.log(`${mode}: ${Math.min(i+slice.length,rows.length)}/${rows.length}; 갱신 ${changed}, 기존반영 ${skipped}`)
  }
  writeReceipt(dir,mode+'-finished.json',plan.summary,{at:now(),checked:rows.length,changed,skipped})
  console.log('실제 DB 갱신 완료. 문서 삭제 없음, 기존 수동 규격 필드 수정 없음. 별도 검증 필수.')
}
async function main(){
  if(mode==='preview')return preview()
  if(!['preflight','pilot','verify-pilot','apply'].includes(mode))throw new Error('지원하지 않는 모드')
  const dir=option('--plan')
  if(!dir)throw new Error('--plan 보고서 폴더 경로가 필요합니다')
  const planDir=path.resolve(ROOT,dir),plan=loadPlan(planDir)
  if(['pilot','apply'].includes(mode))gateWrite(mode,{confirmProject:option('--confirm-project'),confirmWrite:option('--confirm-write'),backupResource:option('--backup-resource')})
  const {db}=await dbClient()
  if(mode==='preflight')return preflight(db,planDir,plan)
  if(mode==='verify-pilot')return verifyPilot(db,planDir,plan)
  requireFreshReceipt(planDir,'preflight.json',plan.summary.planSha256)
  if(mode==='apply')requireFreshReceipt(planDir,'pilot-verified.json',plan.summary.planSha256)
  return writeRows(db,planDir,plan,mode)
}
main().catch(err=>{console.error('E-6 실행 중단:',err?.message||String(err));process.exitCode=1})
