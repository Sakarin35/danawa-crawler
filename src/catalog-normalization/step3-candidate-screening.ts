/**
 * Step 3: 데이터 품질만으로 1차 자동추천 후보를 선별한다.
 * 이 함수는 부품 간 호환성을 판정하지 않는다. "candidate"는 아직 pass가 아니다.
 * Firestore 접근/쓰기 없음. 단계 4의 견적 전체 검증 통과 전에는 사용자에게
 * '호환성이 검증된 견적'으로 내보내면 안 된다.
 */
import type {
  BuildCategory, ComponentLike, NormalizedComponent,
} from './component-normalization'

export type CatalogScreeningStatus = 'candidate' | 'unverified' | 'excluded'
export type CatalogScreening = {
  status: CatalogScreeningStatus
  autoRecommendationCandidate: boolean
  reasons: string[]
}

const positiveNumber = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v > 0
const nonempty = (v: unknown): boolean =>
  typeof v === 'string' && v.trim().length > 0
const nonemptyArray = (v: unknown): boolean =>
  Array.isArray(v) && v.length > 0 && v.every(nonempty)

const CONDITIONAL_DIMENSIONS =
  /(?:VGA\s*길이|CPU\s*쿨러\s*높이|파워\s*장착\s*길이)\s*\d+(?:\.\d+)?\s*[~～−–-]\s*\d+(?:\.\d+)?\s*mm/i

export function assessAutoRecommendationCandidate(
  category: BuildCategory,
  item: ComponentLike,
  result: NormalizedComponent,
): CatalogScreening {
  if (!result.eligibility.eligible) {
    return {
      status: 'excluded',
      autoRecommendationCandidate: false,
      reasons: [`product-type:${result.eligibility.type}`],
    }
  }

  const s = result.specs
  const reasons: string[] = []
  const need = (field: string, ok: boolean) => {
    if (!ok) reasons.push(`unverified:${field}`)
  }

  switch (category) {
    case 'cpu':
      need('socket', nonempty(s.socket))
      // 프로세서가 복수 DDR 세대를 지원하는 경우는 추후 조합별 검증 필요.
      need('ddr', nonempty(s.ddr))
      break
    case 'mb':
      need('socket', nonempty(s.socket))
      need('ddr', nonempty(s.ddr))
      need('formFactor', nonempty(s.formFactor))
      break
    case 'memory':
      need('ddr', nonempty(s.ddr))
      need('capacityGb', positiveNumber(s.capacityGb))
      need('moduleCount', positiveNumber(s.moduleCount))
      break
    case 'vga':
      need('gpuLengthMm', positiveNumber(s.gpuLengthMm))
      need('vramGb', positiveNumber(s.vramGb))
      need('chipsetBrand', nonempty(s.chipsetBrand))
      need('gpuPowerBasis', positiveNumber(s.gpuPowerW) || positiveNumber(s.gpuRecommendedPsuW))
      // 메인보드만으로 전력을 공급받는 카드도 있으므로 커넥터 누락만으로
      // 물리적 불량이라 단정하지 않지만 자동 추천은 보류한다.
      need('powerConnectors', nonemptyArray(s.powerConnectors) ||
        /(?:보조\s*전원|전원\s*포트)\s*(?:없음|미사용|불필요|미지원)/i.test(String(item.specs || item.description || '')))
      break
    case 'ssd':
      need('capacityGb', positiveNumber(s.capacityGb))
      need('interfaceType', nonempty(s.interfaceType))
      // M.2 NVMe/SATA 지원 관계는 추후 메인보드 조합 단계에서 재검사.
      break
    case 'power':
      need('psuWatt', positiveNumber(s.psuWatt))
      need('psuFormFactor', nonempty(s.psuFormFactor))
      need('psuLengthMm', positiveNumber(s.psuLengthMm))
      break
    case 'case':
      need('supportedMotherboards', nonemptyArray(s.supportedMotherboards))
      need('caseSize', nonempty(s.caseSize))
      need('maxGpuLengthMm', positiveNumber(s.maxGpuLengthMm))
      need('maxCoolerHeightMm', positiveNumber(s.maxCoolerHeightMm))
      need('maxPsuLengthMm', positiveNumber(s.maxPsuLengthMm))
      need('supportedPsuFormFactors', nonemptyArray(s.supportedPsuFormFactors))
      if (CONDITIONAL_DIMENSIONS.test(String(item.specs || item.description || ''))) {
        reasons.push('unverified:conditional-dimension-range')
      }
      break
    case 'cooler':
      need('sockets', nonemptyArray(s.sockets))
      need('coolerType', s.coolerType === 'air' || s.coolerType === 'liquid')
      if (s.coolerType === 'air') need('coolerHeightMm', positiveNumber(s.coolerHeightMm))
      if (s.coolerType === 'liquid') {
        need('radiatorClassMm', positiveNumber(s.radiatorClassMm))
        need('radiatorLengthMm', positiveNumber(s.radiatorLengthMm))
        need('radiatorThicknessMm', positiveNumber(s.radiatorThicknessMm))
      }
      break
  }

  return reasons.length
    ? { status: 'unverified', autoRecommendationCandidate: false, reasons }
    : { status: 'candidate', autoRecommendationCandidate: true, reasons: [] }
}
