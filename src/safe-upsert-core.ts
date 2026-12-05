/**
 * Firestore-only safe update core, independent of Firebase Admin SDK.
 * No deletion. Transactional synchronization of raw and normalized fields.
 */
import type { ComponentData, ComponentType } from './types'

export type CommitMode = 'dry-run' | 'apply'
export type SaveAction = 'created' | 'updated' | 'unchanged' | 'review' | 'would-create' | 'would-update'
export interface SaveResult { action:SaveAction; reason:string; documentId?:string }
export type Prepared = {
  action:'update';reason:string;fields:{specsData:unknown;catalogScreening:unknown;specsMeta:unknown;specsEvidence:unknown}
} | {action:'unchanged';reason:string} | {action:'review';reason:string}
export type Prepare = (category:string, next:ComponentData, existing:Record<string,unknown>|null, extractedAt:string) => Prepared
export type SafeUpsertInput = { db:any; component:ComponentData; prepare:Prepare; mode:CommitMode; extractedAt?:string }
const categories:Record<ComponentType,string> = {Vga:'vga',Cpu:'cpu','M.B':'mb',Memory:'memory',SSD:'ssd',Case:'case',Cooler:'cooler',Power:'power'}

/** Preserve historical crawler naming for existing ordinary product names. */
export function legacyDocumentId(name:string):string {
  if(typeof name !== 'string') throw new Error('제품명이 문자열이 아닙니다.')
  const normalized=name.replace(/[\/.\[\]*`#]/g,'_').replace(/\s+/g,'_')
  let output=''
  for(const ch of normalized) {
    if(Buffer.byteLength(output+ch,'utf8')>1450) break
    output+=ch
  }
  if(!output || output==='.' || output==='..' || output.includes('/')) throw new Error('제품명으로 유효한 문서 ID를 만들 수 없습니다.')
  return output
}
function productCode(url:unknown):string|null {
  if(typeof url!=='string' || !url.trim())return null
  try {
    const parsed=new URL(url)
    if(!/(^|\.)danawa\.com$/i.test(parsed.hostname))return null
    const code=parsed.searchParams.get('pcode')
    return code && /^\d{4,20}$/.test(code) ? code : null
  } catch {return null}
}
function matchesIdentity(oldDoc:Record<string,unknown>, next:ComponentData):boolean {
  const oldCode=productCode(oldDoc.url)
  const nextCode=productCode(next.url)
  if(oldCode && nextCode)return oldCode===nextCode
  if(typeof oldDoc.url==='string' && oldDoc.url && next.url && oldDoc.url!==next.url)return false
  return !oldDoc.name || oldDoc.name===next.name
}
function goodSource(x:ComponentData):boolean {
  return !!x && typeof x.name==='string' && !!x.name.trim() &&
    typeof x.specs==='string' && !!x.specs.trim() &&
    Number.isFinite(x.price) && x.price>0 &&
    typeof x.url==='string' && x.url.startsWith('https://')
}
function coreFields(component:ComponentData, prepared:Extract<Prepared,{action:'update'}>, id:string, at:string) {
  // Allowlist only. Never write human-owned fields (specsOverrides, ratings, etc).
  return {
    id,name:component.name,price:component.price,specs:component.specs,
    description:component.description || '',
    image:component.image || '',url:component.url,category:component.category,
    specsData:prepared.fields.specsData,
    specsEvidence:prepared.fields.specsEvidence,
    catalogScreening:prepared.fields.catalogScreening,
    specsMeta:prepared.fields.specsMeta,
    updatedAt:new Date(at),
  }
}
/**
 * Dry-run: Firestore reads without writes. Apply: atomic writes after verified
 * project confirmation in caller. Uses URL matching if a product was renamed.
 */
export async function safeUpsertProduct({db,component,prepare,mode,extractedAt=new Date().toISOString()}:SafeUpsertInput):Promise<SaveResult>{
  if(mode!=='dry-run' && mode!=='apply') throw new Error('저장 모드가 올바르지 않습니다.')
  if(!Object.prototype.hasOwnProperty.call(categories,component.category))throw new Error('지원하지 않는 카테고리입니다.')
  if(!goodSource(component))return {action:'review',reason:'제품명/가격/규격/HTTPS 상세 URL이 유효하지 않습니다.'}
  if(!Number.isFinite(Date.parse(extractedAt)))throw new Error('수집 시각이 올바르지 않습니다.')
  const id=legacyDocumentId(component.name)
  const items=db.collection('crawled_components').doc(component.category).collection('items')
  return db.runTransaction(async(tx:any):Promise<SaveResult>=>{
    let ref=items.doc(id)
    let snapshot=await tx.get(ref)
    // Existing products were keyed by name; stable URL can preserve their prior doc ID.
    if(!snapshot.exists){
      const matched=await tx.get(items.where('url','==',component.url).limit(2))
      if(matched.docs.length>1)return {action:'review',reason:'기존 URL이 여러 문서에 존재해 ID를 확정할 수 없음'}
      if(matched.docs.length===1){
        snapshot=matched.docs[0]
        ref=snapshot.ref
      }
    }
    const existing:Record<string,unknown>|null=snapshot.exists?snapshot.data():null
    const actualId=snapshot.exists?snapshot.id:id
    if(snapshot.exists && existing && !matchesIdentity(existing,component))
      return {action:'review',reason:'제품명 또는 다나와 제품 코드 충돌: 원본 문서 유지'}
    if(snapshot.exists && existing?.id && existing.id!==actualId)
      return {action:'review',reason:'기존 문서 ID와 저장된 id 필드 불일치: 검토 필요'}
    const planned=prepare(categories[component.category],component,existing,extractedAt)
    if(planned.action==='review')return {action:'review',reason:planned.reason,documentId:actualId}
    // Preserve any previously excluded product unless a person explicitly reviews it.
    // Parser changes must never silently promote a prohibited product into AI candidates.
    if(existing && typeof existing.catalogScreening==='object' && existing.catalogScreening !== null) {
      const before=existing.catalogScreening as {status?:unknown}
      if(before.status==='excluded' && planned.action==='update' &&
         (planned.fields.catalogScreening as {status?:unknown})?.status !== 'excluded')
        return {action:'review',reason:'기존 excluded 제품의 자동 승격 방지: 수동 검토 필요',documentId:actualId}
    }
    const mediaChanged=!!existing && (
      (existing.image||'')!==(component.image||'') || (existing.url||'')!==component.url || existing.category!==component.category
    )
    if(planned.action==='unchanged' && !mediaChanged)
      return {action:'unchanged',reason:'기존 정보와 동일',documentId:actualId}
    if(mode==='dry-run')return {action:snapshot.exists?'would-update':'would-create',reason:planned.reason,documentId:actualId}
    if(planned.action==='unchanged'){
      tx.update(ref,{image:component.image||'',url:component.url,category:component.category,updatedAt:new Date(extractedAt)})
      return {action:'updated',reason:'이미지/URL 변경 반영',documentId:actualId}
    }
    const fields=coreFields(component,planned,actualId,extractedAt)
    if(snapshot.exists)tx.update(ref,fields)  // Top-level whole specsData map replacement
    else tx.create(ref,{...fields,createdAt:new Date(extractedAt)})
    return {action:snapshot.exists?'updated':'created',reason:planned.reason,documentId:actualId}
  })
}
