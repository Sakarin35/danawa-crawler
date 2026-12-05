/**
 * Step 4-E: single normalization contract for historical backfill AND all future crawls.
 * This module does not read/write Firestore and never overwrites specsOverrides.
 * The caller remains responsible for atomic persistence of raw fields + returned patch.
 */
import { normalizeComponent, type BuildCategory, type ComponentLike } from './component-normalization'
import { assessAutoRecommendationCandidate } from './step3-candidate-screening'
import { extractCrawlEnrichment, CRAWL_ENRICHMENT_VERSION, type FieldEvidence } from './crawler-spec-enrichment'
import type { StructuredSpecs } from './component-specs-schema'

export {extractCrawlEnrichment} from './crawler-spec-enrichment'
export const INGESTION_PIPELINE_VERSION = CRAWL_ENRICHMENT_VERSION

export interface RawCrawledPart extends ComponentLike {
  name: string
  price: number
  specs: string
  description?: string
}
export interface ExistingPartState extends Partial<RawCrawledPart> {
  specsData?: Record<string,unknown>
  specsOverrides?: Record<string,unknown>
  catalogScreening?: unknown
  specsMeta?: Record<string,unknown>
}
export type NormalizedFields = {
  specsData: Partial<StructuredSpecs>
  catalogScreening: {status:'candidate'|'unverified'|'excluded',autoRecommendationCandidate:boolean,reasons:string[]}
  specsEvidence: Record<string,FieldEvidence>
}
export type PreparedUpdate =
  | {action:'update', fields:NormalizedFields & {specsMeta:{schemaVersion:number,parserVersion:string,source:'original-specs',extractedAt:string}}, reason:string}
  | {action:'unchanged',reason:string}
  | {action:'review',reason:string}

const isRecord=(v:unknown):v is Record<string,unknown> => typeof v==='object' && v!==null && !Array.isArray(v)
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (isRecord(value)) return `{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`
  return value===undefined ? 'undefined' : JSON.stringify(value)
}
const validSource=(s:RawCrawledPart) =>
  typeof s.name==='string' && s.name.trim().length>0 &&
  typeof s.specs==='string' && s.specs.trim().length>0 &&
  Number.isFinite(s.price) && s.price>0

/** Re-evaluate from CURRENT raw text; never layer today's auto fields over yesterday's. */
export function normalizeCrawledPart(
  category: BuildCategory, source: RawCrawledPart,
  verifiedOverrides: Record<string,unknown> = {},
): NormalizedFields {
  if (!validSource(source)) throw new Error('원본 제품명/가격/규격이 비어 있거나 유효하지 않습니다.')
  const basic=normalizeComponent(category,{name:source.name,specs:source.specs,description:source.description})
  const extra=extractCrawlEnrichment(category,source.specs)
  // Firestore refuses undefined map values. JSONL/legacy migration already drop them.
  const specsData=Object.fromEntries(
    Object.entries({...basic.specs,...extra.fields}).filter(([,value])=>value!==undefined)
  ) as Partial<StructuredSpecs>
  // Human-verified overrides can satisfy quality gates, but can never change product type eligibility.
  const screen=assessAutoRecommendationCandidate(category,source,{
    eligibility:basic.eligibility,
    specs:{...specsData,...verifiedOverrides},
  })
  return {
    specsData,
    catalogScreening:screen,
    specsEvidence:extra.evidence,
  }
}

/**
 * Safe update policy:
 * - no raw field/price changes are performed here;
 * - never writes specsOverrides;
 * - if prior specsData differs from what the parser could reproduce from its old
 *   raw input, block the update for review (likely external/manual information);
 * - a product with unchanged normalized fields produces no write.
 *
 * The scraper must commit fresh raw fields AND the computed fields together.
 */
export function prepareCrawledPartUpdate(
  category: BuildCategory,
  next: RawCrawledPart,
  existing: ExistingPartState | null,
  extractedAt: string,
): PreparedUpdate {
  if (!validSource(next)) return {action:'review',reason:'제품명·가격·원본 규격 부족: 기존 필드를 유지'}
  if (!Number.isFinite(Date.parse(extractedAt))) return {action:'review',reason:'검증할 수 없는 수집 시각'}
  if (existing?.specsData && Object.keys(existing.specsData).length) {
    if (!existing.name || !existing.specs || !existing.price) {
      return {action:'review',reason:'기존 specsData의 출처 원문이 없어 안전한 재생성이 불가능'}
    }
    try {
      const previous=normalizeCrawledPart(category,existing as RawCrawledPart)
      const oldExtraFields=Object.keys(existing.specsData).filter(key=>!(key in previous.specsData))
      if (oldExtraFields.length) {
        return {action:'review',reason:`기존 specsData에 파서가 생성하지 않은 필드 존재(${oldExtraFields.join(',')}): 수동 검토 후 specsOverrides로 이전 필요`}
      }
      // If current auto fields were edited by a user, do NOT silently replace.
      for (const [key,value] of Object.entries(existing.specsData)) {
        if (canonical(value)!==canonical((previous.specsData as Record<string,unknown>)[key])) {
          return {action:'review',reason:`기존 specsData.${key}에 원본과 다른 값: 수동 정정 여부 점검 필요`}
        }
      }
    } catch {
      return {action:'review',reason:'기존 원본 규격의 파서 재생성 실패'}
    }
  }
  const computed=normalizeCrawledPart(category,next,existing?.specsOverrides)
  const existingScreen=isRecord(existing?.catalogScreening) ? existing.catalogScreening : null
  const autoSame=existing?.specsData && canonical(existing.specsData)===canonical(computed.specsData)
  const screenSame=existingScreen && canonical(existingScreen)===canonical(computed.catalogScreening)
  const evidenceSame=existing?.specsMeta?.parserVersion===INGESTION_PIPELINE_VERSION &&
    isRecord((existing as Record<string,unknown>).specsEvidence) &&
    canonical((existing as Record<string,unknown>).specsEvidence)===canonical(computed.specsEvidence)
  const rawSame= existing && existing.name===next.name && existing.price===next.price &&
    existing.specs===next.specs && (existing.description ?? '')===(next.description ?? '')
  if (existing && autoSame && screenSame && rawSame && evidenceSame) {
    return {action:'unchanged',reason:'원문 및 추출값 동일: 중복 쓰기 방지'}
  }
  return {action:'update',fields:{
    ...computed,
    specsMeta:{schemaVersion:1,parserVersion:INGESTION_PIPELINE_VERSION,source:'original-specs',extractedAt},
  },reason: existing?'원문/파서 변경에 따른 자동 추출값 재생성':'신규 제품의 자동 추출값 생성'}
}
