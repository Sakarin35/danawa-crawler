'use strict'
/** Stage 4 E-6: pure helpers; Firebase/network free. This file belongs to crawler Git repo. */
const crypto = require('node:crypto')
const CATEGORIES=Object.freeze(['Cpu','M.B','Memory','Vga','SSD','Power','Case','Cooler'])
const CATEGORY_MAP=Object.freeze({Cpu:'cpu','M.B':'mb',Memory:'memory',Vga:'vga',SSD:'ssd',Power:'power',Case:'case',Cooler:'cooler'})
const OWN_FIELDS=Object.freeze(['specsData','specsEvidence','catalogScreening','specsMeta'])
const FINGERPRINT_FIELDS=Object.freeze(['id','name','price','specs','description','url','category','specsData','specsEvidence','catalogScreening','specsMeta','specsOverrides'])
const REQUIRED=Object.freeze({
  'M.B':{
    m2SlotCapabilities:s=>Array.isArray(s.m2SlotCapabilities)&&s.m2SlotCapabilities.length>0,
    m2SlotInventoryComplete:s=>s.m2SlotInventoryComplete===true,
  },
  SSD:{m2ProtocolAndLength:s=>['NVMe','SATA'].includes(s.ssdM2Protocol)&&[30,42,60,80,110].includes(s.ssdM2LengthMm)},
  Vga:{
    gpuAuxRequirements:s=>s.gpuRequiresAuxPower===false||s.gpuRequiresAuxPower===true&&Array.isArray(s.gpuAuxConnectors)&&s.gpuAuxConnectors.length>0,
    gpuThicknessSlots:s=>Number.isFinite(s.gpuThicknessSlots)&&s.gpuThicknessSlots>0,
  },
  Power:{
    psuIndependentGpuCables:s=>Array.isArray(s.psuGpuConnectors)&&s.psuGpuConnectors.length>0,
    psuGpuConnectorInventoryComplete:s=>s.psuGpuConnectorInventoryComplete===true,
  },
  Case:{maxGpuThicknessSlots:s=>Number.isFinite(s.maxGpuThicknessSlots)&&s.maxGpuThicknessSlots>0},
})
function isRecord(x){return x!==null&&typeof x==='object'&&!Array.isArray(x)&&!(x instanceof Date)}
function canonical(value){
  if(value===undefined)return 'undefined'
  if(value===null)return 'null'
  if(value instanceof Date)return JSON.stringify(value.toISOString())
  if(Array.isArray(value))return '['+value.map(canonical).join(',')+']'
  if(isRecord(value))return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}'
  return JSON.stringify(value)
}
function digest(x){return crypto.createHash('sha256').update(typeof x==='string'?x:canonical(x)).digest('hex')}
function selectKeys(data,keys){const v={};for(const key of keys)if(Object.prototype.hasOwnProperty.call(data,key))v[key]=data[key];return v}
function fingerprint(doc){return digest(selectKeys(doc,FINGERPRINT_FIELDS))}
function stamp(doc){if(!doc)return null; if(typeof doc.seconds==='number'&&typeof doc.nanoseconds==='number')return [doc.seconds,doc.nanoseconds]; if(typeof doc._seconds==='number'&&typeof doc._nanoseconds==='number')return [doc._seconds,doc._nanoseconds];return null}
function validTimestamp(s){return Array.isArray(s)&&s.length===2&&s.every(Number.isInteger)}
function compareScreen(a,b){const x=a||{},y=b||{};return x.status===y.status&&x.autoRecommendationCandidate===y.autoRecommendationCandidate}
function plannedRow(category,docId,existing,updateTime,prepare,extractedAt){
  if(!Object.prototype.hasOwnProperty.call(CATEGORY_MAP,category)||typeof docId!=='string'||!docId||docId.includes('/'))throw new Error('문서 경로가 올바르지 않습니다')
  const docPath=`crawled_components/${category}/items/${docId}`
  const s=stamp(updateTime)
  if(!validTimestamp(s))throw new Error('Firestore updateTime이 없습니다: '+docPath)
  if(!existing || typeof existing!=='object' || Array.isArray(existing))return {status:'review',reason:'DB 원본 데이터 구조 오류',docPath}
  if(existing.id!==undefined&&existing.id!==docId)return {status:'review',reason:'문서 ID와 id 필드 불일치',docPath}
  if(existing.category!==undefined&&existing.category!==category)return {status:'review',reason:'문서 카테고리 불일치',docPath}
  let prepared
  try{prepared=prepare(CATEGORY_MAP[category],{name:existing.name,price:existing.price,specs:existing.specs,description:existing.description},existing,extractedAt)}
  catch(err){return {status:'review',reason:'파서 예외: '+(err&&err.message?err.message:'unknown'),docPath}}
  if(!prepared || !['review','unchanged','update'].includes(prepared.action))return {status:'review',reason:'파서 반환 형식 오류',docPath}
  if(prepared.action==='review')return {status:'review',reason:prepared.reason||'수동 검토 필요',docPath}
  if(prepared.action==='unchanged')return {status:'unchanged',reason:prepared.reason||'변경 없음',docPath}
  // Existing metadata or evidence that is not clearly machine-owned must never be discarded.
  const screenExtra=Object.keys(existing.catalogScreening||{}).filter(k=>!['status','autoRecommendationCandidate','reasons'].includes(k))
  if(screenExtra.length)return {status:'review',reason:'기존 추천 선별에 사용자 정의 메타데이터 있음',docPath}
  const metaExtra=Object.keys(existing.specsMeta||{}).filter(k=>!['schemaVersion','parserVersion','source','extractedAt'].includes(k))
  if(metaExtra.length)return {status:'review',reason:'기존 정규화 메타데이터에 사용자 정의 필드 있음',docPath}
  const evidence=existing.specsEvidence||{}
  if(!isRecord(evidence))return {status:'review',reason:'기존 근거 필드 구조 오류',docPath}
  if(Object.values(evidence).some(v=>!isRecord(v)||v.origin!=='crawler-specs'))
    return {status:'review',reason:'기존 근거에 수동·외부 검증 데이터가 포함되어 보존 필요',docPath}
  const fields=prepared.fields
  if(!fields || OWN_FIELDS.some(k=>!Object.prototype.hasOwnProperty.call(fields,k)))return {status:'review',reason:'필수 정규화 결과 일부 누락',docPath}
  if(!isRecord(fields.specsData)||!isRecord(fields.specsMeta)||!isRecord(fields.specsEvidence)||!isRecord(fields.catalogScreening))return {status:'review',reason:'정규화 필드 구조 오류',docPath}
  if(existing.catalogScreening&&!compareScreen(existing.catalogScreening,fields.catalogScreening))
    return {status:'review',reason:'catalogScreening 상태/적격성이 달라져 별도 검토 필요',docPath}
  // Do not change legacy screening if previously excluded. Changes to screening reasons are allowed only if eligibility stayed identical.
  if(existing.catalogScreening?.status==='excluded'&&fields.catalogScreening.status!=='excluded')return {status:'review',reason:'excluded 자동 승격 차단',docPath}
  return {status:'update',docPath,category,updateTime:s,
    beforeHash:fingerprint(existing),afterHash:fingerprint({...existing,...fields}),
    before:selectKeys(existing,OWN_FIELDS),after:selectKeys(fields,OWN_FIELDS),
    reason:prepared.reason||'정규화 갱신'}
}
function eligible(data){return data?.catalogScreening?.status==='candidate'&&data.catalogScreening.autoRecommendationCandidate===true}
function effective(data){return {...(isRecord(data.specsData)?data.specsData:{}),...(isRecord(data.specsOverrides)?data.specsOverrides:{})}}
function coverage(agg,category,before,after,isEligible){
  if(!isEligible||!REQUIRED[category])return
  const curr=agg[category]
  curr.eligible++
  for(const [key,test] of Object.entries(REQUIRED[category])){
    const a=test(effective(before)),b=test(effective(after));const stat=curr.fields[key] ||= {before:0,after:0,newlyReady:0}
    if(a)stat.before++;if(b)stat.after++;if(!a&&b)stat.newlyReady++
  }
}
function newAggregate(){return Object.fromEntries(CATEGORIES.map(cat=>[cat,{scanned:0,eligible:0,status:{update:0,review:0,unchanged:0},fields:{}}]))}
function classifyLive(row,snap){
  if(!snap.exists)return 'missing'
  const live=snap.data()
  if(fingerprint(live)===row.afterHash)return 'applied'
  if(fingerprint(live)!==row.beforeHash)return 'stale'
  const modified=stamp(snap.updateTime)
  return modified&&modified[0]===row.updateTime[0]&&modified[1]===row.updateTime[1]?'original':'stale'
}
function gateWrite(mode,args){
  if(mode!=='pilot'&&mode!=='apply')throw new Error('지원하지 않는 쓰기 모드')
  if(args.confirmProject!=='computerzone-176e4')throw new Error('Firestore 프로젝트 ID 확인 누락')
  if(args.confirmWrite!==(mode==='pilot'?'WRITE_PILOT':'WRITE_ALL'))throw new Error('쓰기 확인 문구가 올바르지 않습니다')
  if(!/^projects\/computerzone-176e4\/locations\/[a-z0-9-]+\/backups\/[a-zA-Z0-9_-]+$/.test(args.backupResource||''))
    throw new Error('사전에 확인한 Firestore 관리형 백업 리소스를 입력해야 합니다')
}
module.exports={CATEGORIES,CATEGORY_MAP,OWN_FIELDS,REQUIRED,canonical,digest,fingerprint,stamp,plannedRow,eligible,effective,coverage,newAggregate,gateWrite,classifyLive}
