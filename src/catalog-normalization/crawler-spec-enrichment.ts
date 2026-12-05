/**
 * Step 4-E: conservative, repeatable extraction of additional structured facts.
 * Input is crawler text for ONE product/category, not a whole catalog.
 * No Firestore SDK, no network requests, and no writes.
 *
 * Important: no inference from connector count to INDEPENDENT PSU cables,
 * or from M.2 slot count to per-slot protocols. Explicit complete lists only.
 * Text evidence is not independent proof of manufacturer authenticity.
 */
import type { BuildCategory } from './component-normalization'
import type { StructuredSpecs, GpuPowerConnectorCount, GpuPowerConnectorKind } from './component-specs-schema'

export const CRAWL_ENRICHMENT_VERSION = 'step4e3-extract-v2'
export interface FieldEvidence {
  /** The literal matched excerpt from the crawled specification. */
  excerpt: string
  origin: 'crawler-specs'
}
export type EnrichmentResult = {
  fields: Partial<StructuredSpecs>
  evidence: Record<string, FieldEvidence>
  unresolved: string[]
}

const positive = (value: number) => Number.isFinite(value) && value > 0
const same = <T>(values: T[]): T | undefined => {
  if (!values.length) return undefined
  return values.every(x => x === values[0]) ? values[0] : undefined
}
const SPEC_STOP = /(?:\s+(?:칩셋\s*사양|메모리\s*사양|그래픽\s*출력|냉각\s*방식|제품\s*외형|모니터\s*지원|등록년월|부가기능|기본\s*사양|인터페이스|가로\s*\(|세로\s*\(|권장\s*파워|팬\s*개수|정격출력))/i

function extractGpuAux(source: string): {field?: Pick<StructuredSpecs,'gpuRequiresAuxPower'|'gpuAuxConnectors'>, excerpt?: string, issue?:string} {
  const blocks = [...source.matchAll(/(?:전원\s*(?:포트|커넥터)|보조\s*전원)\s*[:：]?\s*([^\n/]{1,125})/gi)]
  if (!blocks.length) return {}
  const results: Array<{required:boolean, connectors?:GpuPowerConnectorCount[],excerpt:string}> = []
  for (const hit of blocks) {
    const original = hit[1].split(SPEC_STOP)[0].trim()
    const excerpt = `${hit[0].slice(0,hit[0].length-hit[1].length)}${original}`.trim()
    if (/^(?:없음|미사용|불필요|미지원|사용\s*안\s*함|none)(?:\s|$)/i.test(original)) {
      results.push({required:false,excerpt})
      continue
    }
    const connectors = new Map<GpuPowerConnectorKind,number>()
    const TOKEN = /(16\s*핀\s*\(\s*(?:12VHPWR|12V\s*[-]?\s*2\s*[xX]\s*6)\s*\)|8\s*핀(?:\s*\(\s*6\s*\+\s*2\s*\))?|6\s*핀)\s*(?:[x×]\s*(\d+)|(\d+)\s*개)/gi
    const leftovers = original.replace(TOKEN, (matched, kindText: string, x: string, num: string) => {
      const type: GpuPowerConnectorKind = /16\s*핀/i.test(kindText)
        ? /12VHPWR/i.test(kindText) ? '12VHPWR' : '12V_2X6'
        : /8\s*핀/i.test(kindText) ? 'PCIE_8' : 'PCIE_6'
      const count = Number(x || num)
      if (Number.isSafeInteger(count) && count > 0 && count <= 8)
        connectors.set(type, (connectors.get(type) || 0) + count)
      else connectors.set(type, -10000)
      return ''
    }).replace(/[\s,+，＆&]/g,'')
    // Do not silently accept omitted counts, unknown 16-pin type, adapters, or trailing specs.
    if (leftovers || !connectors.size || [...connectors.values()].some(n => n <= 0))
      return {issue:'GPU 보조전원 종류·수량이 모호하여 구조화하지 않음'}
    results.push({required:true, connectors:[...connectors].map(([type,count])=>({type,count})),excerpt})
  }
  if (results.length !== 1) return {issue:'GPU 보조전원 원문이 중복되어 확인 필요'}
  const r = results[0]
  return {field:r.required
    ? {gpuRequiresAuxPower:true,gpuAuxConnectors:r.connectors}
    : {gpuRequiresAuxPower:false},excerpt:r.excerpt}
}

function extractExplicitSlots(source: string, category:'vga'|'case'):
  {value?: number, evidence?:string, issue?:string} {
  const re = category === 'vga'
    ? /(?:GPU\s*)?(?:점유\s*슬롯|슬롯\s*두께|GPU\s*두께)\s*[:：]?\s*(\d+(?:\.\d+)?)\s*(?:슬롯|slots?)/gi
    : /(?:GPU|VGA|그래픽\s*카드)\s*(?:최대\s*|장착\s*(?:가능|한계)\s*|허용\s*)?(?:두께|점유\s*슬롯)\s*(?:허용|최대)?\s*[:：]?\s*(\d+(?:\.\d+)?)\s*(?:슬롯|slots?)/gi
  const hits=[...source.matchAll(re)]
  if (!hits.length) return {}
  const values=hits.map(m=>Number(m[1])).filter(x=>positive(x)&&x<=10)
  const value=same(values)
  if (!value || values.length!==hits.length) return {issue:'GPU 두께 관련 명시값이 서로 다르거나 유효하지 않음'}
  // A case's bare 'GPU thickness' can describe a product, not an allowed clearance.
  if (category==='case' && !hits.every(m=>/(?:최대|허용|장착\s*(?:가능|한계))/i.test(m[0])))
    return {issue:'케이스의 허용 두께라는 근거가 불충분함'}
  return {value,evidence:hits[0][0]}
}

function extractSsdM2(source:string):{protocol?:'NVMe'|'SATA',lengthMm?:number,evidence?:string,issue?:string} {
  const factorHits=[...source.matchAll(/(?:폼\s*팩터|폼팩터|규격)\s*M\.?2\s*(?:\(?\s*(22(?:30|42|60|80|110))\s*\)?)?/gi)]
  if (!factorHits.length) return {}
  const lengths=factorHits.map(m=>m[1]).filter(Boolean).map(code=>Number(code.slice(2)))
  const lengthMm=same(lengths)
  const ifaceHits=[...source.matchAll(/인터페이스\s*[:：]?\s*([^\n/]{1,90})/gi)]
  if (ifaceHits.length!==1) return {lengthMm,issue:'SSD 인터페이스 명시 정보가 없거나 여러 개임'}
  const interfaceText=ifaceHits[0][1].split(/\s+(?=용량|낸드|컨트롤러|순차|읽기|쓰기|TBW|지원기능|출시|등록년월)/i)[0]
  const sata=/\bSATA\s*(?:[123]|III)?\b/i.test(interfaceText)
  const nvme=/\bNVMe\b/i.test(interfaceText)
  if (sata===nvme) return {lengthMm,issue:'SSD M.2의 NVMe/SATA 전기 프로토콜을 확정하지 못함'}
  if (!lengthMm || ![30,42,60,80,110].includes(lengthMm))
    return {issue:'SSD M.2 길이 미기재 또는 중복/충돌'}
  return {protocol:nvme?'NVMe':'SATA',lengthMm,
    evidence:`${factorHits[0][0]} / 인터페이스 ${interfaceText.trim()}`}
}

/**
 * E-3: Only read a *full, explicitly independent* GPU power cable inventory.
 * The usual "PCIe 8핀 2개" on shopping sites describes connectors, NOT cables.
 * Require a dedicated full cable-list label; absent it, keep UNVERIFIED.
 * An extractor cannot certify the truth or provenance of a supplied text.
 */
function extractPsuIndependentGpuCables(source: string):
  {connectors?: GpuPowerConnectorCount[], excerpt?: string, issue?: string} {
  const entries = [...source.matchAll(/(?:GPU\s*전원\s*)?(?:독립|개별)\s*(?:GPU\s*전원\s*)?(?:케이블|선)\s*(?:전체\s*(?:목록|내역)|목록\s*\(\s*전체\s*\))\s*[:：]\s*([^\r\n]+)/gi)]
  if (!entries.length) return {}
  if (entries.length !== 1) return {issue:'파워 독립 GPU 케이블 전체 목록 중복'}
  const excerpt=entries[0][0]
  const raw=entries[0][1].trim()
  if (/\b(?:Y\s*(?:split|분기)|splitter|adapter)\b|분기|변환|어댑터/i.test(raw))
    return {issue:'독립 GPU 케이블 목록에 분기/어댑터 표기가 혼합됨'}
  const token=/(?:PCIe\s*)?(8\s*핀(?:\s*\(\s*6\s*\+\s*2\s*\))?|6\s*핀|12VHPWR|12V\s*[-]?\s*2\s*[xX]\s*6|16\s*핀\s*\(\s*(?:12VHPWR|12V\s*[-]?\s*2\s*[xX]\s*6)\s*\))\s*(?:[x×]\s*(\d+)|(\d+)\s*개)/gi
  const counts=new Map<GpuPowerConnectorKind,number>()
  let residual=raw.replace(token,(_full, kind:string, x:string, n:string)=>{
    const label=kind.replace(/\s/g,'').toUpperCase()
    const type:GpuPowerConnectorKind = label.includes('12VHPWR')?'12VHPWR':
      label.includes('12V-2X6')||label.includes('12V2X6')?'12V_2X6':
      label.startsWith('8')?'PCIE_8':'PCIE_6'
    const count=Number(x||n)
    counts.set(type, (counts.get(type)||0)+count)
    return ''
  })
  residual=residual.replace(/[\s,;+，＆&]/g,'')
  if (!counts.size || residual || [...counts.values()].some(n=>!Number.isSafeInteger(n)||n<1||n>12))
    return {issue:'파워 독립 GPU 케이블 목록의 종류·수량에 미해석 부분이 있음'}
  return {connectors:[...counts].map(([type,count])=>({type,count})),excerpt}
}

/**
 * E-3: Per-slot M.2 capabilities from a *complete* explicit inventory.
 * Supported notation (one line):
 * M.2 전체 슬롯 사양: M2_1=NVMe 2242/2260/2280; M2_2=NVMe/SATA 2280; 총 2개
 * A generic "M.2 2개 / NVMe 지원" cannot be converted to a full inventory.
 */
function extractMotherboardFullM2Inventory(source:string):
  {slots?:Array<{supportedProtocols:Array<'NVMe'|'SATA'>,supportedLengthsMm:number[]}>, excerpt?:string, issue?:string} {
  const entries=[...source.matchAll(/M\.?2\s*(?:전체\s*슬롯\s*사양|슬롯별\s*전체\s*사양)\s*[:：]\s*([^\r\n]+)/gi)]
  if (!entries.length) return {}
  if (entries.length!==1) return {issue:'M.2 전체 슬롯 목록이 여러 개 존재함'}
  const excerpt=entries[0][0]
  const parts=entries[0][1].trim().split(/\s*;\s*/).filter(Boolean)
  const declared=parts.pop()?.match(/^총\s*(\d+)\s*개\s*$/)
  if (!declared) return {issue:'M.2 전체 슬롯 수를 검증할 명시적인 총계가 없음'}
  const count=Number(declared[1])
  if(!Number.isSafeInteger(count)||count<1||count>10||parts.length!==count)
    return {issue:'M.2 개별 슬롯 목록과 전체 개수가 일치하지 않음'}
  const slots=new Map<number,{supportedProtocols:Array<'NVMe'|'SATA'>,supportedLengthsMm:number[]}>()
  for(const part of parts){
    const match=part.match(/^M\.?2[_\s-]?(\d+)\s*[=:]\s*(NVMe(?:\s*\/\s*SATA)?|SATA(?:\s*\/\s*NVMe)?)\s+((?:22(?:30|42|60|80|110))(?:\s*\/\s*22(?:30|42|60|80|110))*)\s*$/i)
    if(!match) return {issue:'M.2 슬롯별 전기 프로토콜 또는 지원 길이가 불명확함'}
    const id=Number(match[1])
    if(!Number.isSafeInteger(id)||id<1||id>10||slots.has(id))
      return {issue:'M.2 슬롯 번호가 중복되거나 유효하지 않음'}
    const protocols: Array<'NVMe'|'SATA'> = /NVMe/i.test(match[2])&&/SATA/i.test(match[2])
      ? ['NVMe','SATA'] : /NVMe/i.test(match[2]) ? ['NVMe']:['SATA']
    const lengths=[...new Set(match[3].split(/\s*\/\s*/).map(x=>Number(x.slice(2))))].sort((a,b)=>a-b)
    if(lengths.some(n=>![30,42,60,80,110].includes(n)))
      return {issue:'M.2 지원 물리 길이 범위 오류'}
    slots.set(id,{supportedProtocols:protocols,supportedLengthsMm:lengths})
  }
  // Prevent claiming a complete inventory from M2_1 + M2_3 without M2_2.
  if([...slots.keys()].some(k=>k>count) || [...Array(count)].some((_,i)=>!slots.has(i+1)))
    return {issue:'M.2 슬롯 번호와 전체 개수에 불일치가 있음'}
  return {slots:[...slots.entries()].sort((a,b)=>a[0]-b[0]).map(([,v])=>v),excerpt}
}

export function extractCrawlEnrichment(
  category: BuildCategory,
  specs: string,
): EnrichmentResult {
  const result: EnrichmentResult = {fields:{},evidence:{},unresolved:[]}
  if (!specs.trim()) return result
  const add = (key:keyof StructuredSpecs, value:unknown, excerpt:string) => {
    ;(result.fields as Record<string,unknown>)[key]=value
    result.evidence[key]={excerpt,origin:'crawler-specs'}
  }
  if (category==='vga') {
    const aux=extractGpuAux(specs)
    if(aux.issue) result.unresolved.push(aux.issue)
    if(aux.field && aux.excerpt) {
      if (aux.field.gpuRequiresAuxPower === false) add('gpuRequiresAuxPower',false,aux.excerpt)
      if (aux.field.gpuRequiresAuxPower === true && aux.field.gpuAuxConnectors) {
        add('gpuRequiresAuxPower',true,aux.excerpt)
        add('gpuAuxConnectors',aux.field.gpuAuxConnectors,aux.excerpt)
      }
    }
    const thickness=extractExplicitSlots(specs,'vga')
    if(thickness.value && thickness.evidence) add('gpuThicknessSlots',thickness.value,thickness.evidence)
    if(thickness.issue) result.unresolved.push(thickness.issue)
  }
  if (category==='case') {
    const thickness=extractExplicitSlots(specs,'case')
    if(thickness.value && thickness.evidence) add('maxGpuThicknessSlots',thickness.value,thickness.evidence)
    if(thickness.issue) result.unresolved.push(thickness.issue)
  }
  if (category==='ssd') {
    const ssd=extractSsdM2(specs)
    if(ssd.protocol && ssd.lengthMm && ssd.evidence){
      add('ssdM2Protocol',ssd.protocol,ssd.evidence)
      add('ssdM2LengthMm',ssd.lengthMm,ssd.evidence)
    }
    if(ssd.issue) result.unresolved.push(ssd.issue)
  }
  if (category==='power') {
    const psu=extractPsuIndependentGpuCables(specs)
    if (psu.issue) result.unresolved.push(psu.issue)
    if (psu.connectors && psu.excerpt) {
      add('psuGpuConnectors',psu.connectors,psu.excerpt)
      add('psuGpuConnectorInventoryComplete',true,psu.excerpt)
    }
  }
  if (category==='mb') {
    const mb=extractMotherboardFullM2Inventory(specs)
    if(mb.issue) result.unresolved.push(mb.issue)
    if(mb.slots && mb.excerpt) {
      add('m2SlotCapabilities',mb.slots,mb.excerpt)
      add('m2SlotInventoryComplete',true,mb.excerpt)
    }
  }
  // No conversion from generic PSU connector quantities or M.2 slot counts.
  // External manufacturer evidence must still be checked independently.
  return result
}
