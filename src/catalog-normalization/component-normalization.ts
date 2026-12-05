/**
 * lib/component-normalization.ts
 *
 * Firestore 원문 규격의 읽기 전용 정규화.
 * 원문에 없는 값은 만들어내지 않는다.
 *
 * 2단계 최종 보완:
 * - CPU/GPU/RAM/SSD 등 구조화 규격 추출
 * - 보조전원 커넥터의 다른 규격 혼입 방지
 * - 복수 GPU 보조전원 커넥터 지원
 * - 기존 적격성 및 물리 호환성 필드 유지
 */

export type BuildCategory =
  | "cpu"
  | "mb"
  | "memory"
  | "ssd"
  | "vga"
  | "power"
  | "case"
  | "cooler"

export type ProductEligibility = {
  eligible: boolean
  type: string
  reason: string
}

export interface ExtractedSpecs {
  socket?: string
  sockets?: string[]
  ddr?: string
  formFactor?: string

  cpuBrand?: "Intel" | "AMD"
  coreCount?: number
  threadCount?: number
  hasIntegratedGpu?: boolean
  cpuTdpW?: number

  memorySlots?: number
  maxMemoryGb?: number
  m2Slots?: number

  capacityGb?: number
  moduleCount?: number
  speedMtS?: number

  vramGb?: number
  chipsetBrand?: "NVIDIA" | "AMD" | "Intel"
  gpuModel?: string
  gpuThicknessSlots?: number
  powerConnectors?: string[]

  gpuLengthMm?: number
  gpuRecommendedPsuW?: number
  gpuPowerW?: number

  interfaceType?: string
  pcieGeneration?: number
  advertisedReadMBps?: number
  advertisedWriteMBps?: number

  supportedMotherboards?: string[]
  caseSize?: string
  maxGpuLengthMm?: number
  maxCoolerHeightMm?: number
  maxPsuLengthMm?: number

  psuLengthMm?: number
  psuFormFactor?: string
  supportedPsuFormFactors?: string[]
  psuWatt?: number

  coolerType?: "air" | "liquid"
  coolerHeightMm?: number
  radiatorClassMm?: number
  radiatorLengthMm?: number
  radiatorThicknessMm?: number
  supportedRadiatorClassesMm?: number[]
}

export type NormalizedComponent = {
  eligibility: ProductEligibility
  specs: ExtractedSpecs
}

export interface ComponentLike {
  name?: string
  specs?: string
  description?: string
}

function raw(c: ComponentLike): string {
  return String(
    c.specs || c.description || "",
  ).replace(/\r/g, "")
}

function near(
  s: string,
  re: RegExp,
): number | undefined {
  const m = s.match(re)

  if (!m?.[1]) {
    return undefined
  }

  const n = Number(
    m[1].replace(/,/g, ""),
  )

  return Number.isFinite(n)
    ? n
    : undefined
}

function phrase(
  s: string,
  re: RegExp,
): string | undefined {
  return s.match(re)?.[1]?.trim()
}

function socketList(
  s: string,
): string[] {
  const matches = [
    ...s.matchAll(
      /\b(?:LGA\s*[- ]?\d{3,4}x?|AM[345]\+?|FM[12]\+?)(?![A-Za-z0-9])/gi,
    ),
  ]

  return [
    ...new Set(
      matches.map((m) =>
        m[0]
          .replace(/[\s-]/g, "")
          .toUpperCase(),
      ),
    ),
  ]
}

function factor(
  value: string,
): string | undefined {
  const f = value
    .toUpperCase()
    .replace(/\s/g, "")
    .replace(/_/g, "-")

  if (
    /^(?:M-?ITX|MINI-?ITX|ITX)$/.test(f)
  ) {
    return "ITX"
  }

  if (
    /^(?:M-?ATX|MICRO-?ATX|MATX)$/.test(f)
  ) {
    return "MATX"
  }

  if (
    /^(?:E-?ATX|EATX)$/.test(f)
  ) {
    return "EATX"
  }

  if (f === "ATX") {
    return "ATX"
  }

  return undefined
}

const factorToken =
  /E-?ATX|M-?ATX|MICRO-?ATX|MINI-?ITX|M-?ITX|\bATX\b|\bITX\b/gi

function supportedBoards(
  s: string,
): string[] {
  const m = s.match(
    /지원\s*보드\s*규격\s*([\s\S]*?)(?=VGA\s*길이|CPU\s*쿨러\s*높이|케이스\s*크기|파워\s*포함|지원\s*파워|내부\s*확장|\[|$)/i,
  )

  if (!m) {
    return []
  }

  const found = [
    ...m[1].matchAll(factorToken),
  ]
    .map((x) => factor(x[0]))
    .filter(
      (x): x is string =>
        Boolean(x),
    )

  return [
    ...new Set(found),
  ]
}

/**
 * CPU 내장 그래픽 확인.
 *
 * true      명시적으로 탑재
 * false     명시적으로 미탑재
 * undefined 확인 불가
 */
function integratedGpuStatus(
  s: string,
): boolean | undefined {
  const prefix =
    /내장\s*그래픽(?:\s*내장\s*그래픽)?\s*[:：]?\s*/

  const negative = new RegExp(
    prefix.source +
      "(?:미탑재|미지원|미포함|미장착|없음|없다|X\\b)",
    "i",
  )

  if (negative.test(s)) {
    return false
  }

  const positive = new RegExp(
    prefix.source +
      "(?:탑재|지원|있음|인텔|Intel|AMD|Radeon|UHD|Iris|Arc|라데온)",
    "i",
  )

  if (positive.test(s)) {
    return true
  }

  return undefined
}

function cpuBrand(
  c: ComponentLike,
  s: string,
): "Intel" | "AMD" | undefined {
  const maker = phrase(
    s,
    /제조회사\s*(AMD|Intel|인텔)\b/i,
  )

  if (maker) {
    return /^AMD$/i.test(maker)
      ? "AMD"
      : "Intel"
  }

  const name = c.name || ""

  if (
    /\bAMD\b|라이젠|RYZEN|EPYC/i.test(name) ||
    /소켓\s*구분\s*AMD/i.test(s)
  ) {
    return "AMD"
  }

  if (
    /\bIntel\b|인텔|코어\s*i[3579]/i.test(name) ||
    /소켓\s*구분\s*인텔/i.test(s)
  ) {
    return "Intel"
  }

  return undefined
}

function gpuChipsetBrand(
  s: string,
): "NVIDIA" | "AMD" | "Intel" | undefined {
  const value = phrase(
    s,
    /칩셋\s*제조사\s*(NVIDIA|AMD|Intel|인텔)/i,
  )

  if (value) {
    if (/NVIDIA/i.test(value)) {
      return "NVIDIA"
    }

    if (/AMD/i.test(value)) {
      return "AMD"
    }

    return "Intel"
  }

  if (/\bNVIDIA\s*칩셋/i.test(s)) {
    return "NVIDIA"
  }

  if (/\bAMD\s*칩셋/i.test(s)) {
    return "AMD"
  }

  if (/\bIntel\s*칩셋/i.test(s)) {
    return "Intel"
  }

  return undefined
}

/**
 * 2단계 보완 핵심 함수.
 *
 * 전원 포트 뒤에 GPU 길이/출력 단자 등의
 * 다른 규격이 이어져도 커넥터만 추출한다.
 *
 * 예시:
 * "8핀 x1 가로(길이) 251mm"
 *     -> ["8핀 x1"]
 *
 * "16핀(12V2x6) x1 가로(길이) 246mm"
 *     -> ["16핀(12V2x6) x1"]
 *
 * "8핀(6+2) x2 + 6핀 x1"
 *     -> ["8핀(6+2) x2", "6핀 x1"]
 *
 * 커넥터 정보가 없다면 undefined.
 */
function extractGpuPowerConnectors(
  s: string,
): string[] | undefined {
  const portText = phrase(
    s,
    /전원\s*(?:포트|커넥터)\s*([^\n]{1,150})/i,
  )

  if (!portText) {
    return undefined
  }

  // 동일한 줄에 이어지는 다른 제품 정보는 제외.
  const relevantText = portText.split(
    /\s+(?=(?:가로\s*\(|가로\s+|세로\s*\(|세로\s+|두께\s+|GPU\s*길이|VGA\s*길이|그래픽\s*출력|출력\s*단자|팬\s*개수|냉각\s*방식|제품\s*외형|제품\s*크기))/i,
  )[0]

  // '핀'이 포함된 실제 커넥터 표현만 수집.
  const tokenPattern =
    /(\d{1,2}\s*핀(?:\s*\([^)\n]{1,24}\))?(?:\s*[x×]\s*\d+|\s*\d+\s*개)?)/gi

  const matches = [
    ...relevantText.matchAll(
      tokenPattern,
    ),
  ]

  if (!matches.length) {
    return undefined
  }

  const connectors = matches.map((m) =>
    m[1]
      .replace(/\s+/g, " ")
      .replace(/(\d)\s+핀/g, "$1핀")
      .replace(/\(\s*/g, "(")
      .replace(/\s*\)/g, ")")
      .replace(/(핀(?:\s*\([^)]*\))?)\s*[x×]\s*(\d+)/i, "$1 x$2")
      .trim(),
  )

  return [
    ...new Set(connectors),
  ]
}

/**
 * 기존 제품 유형 적격성 검사.
 * 범주 확인 불가 제품은 자동 추천 후보에서 제외.
 */
function typeEligibility(
  category: BuildCategory,
  c: ComponentLike,
  s: string,
): ProductEligibility {
  const name = String(c.name || "")

  const deny = (
    type: string,
    reason: string,
  ): ProductEligibility => ({
    eligible: false,
    type,
    reason,
  })

  const allow = (
    type: string,
  ): ProductEligibility => ({
    eligible: true,
    type,
    reason:
      "명시된 제품 규격으로 유형 확인",
  })

  const uncertain = (
    reason: string,
  ) => deny("unknown", reason)

  if (category === "cooler") {
    const kind =
      phrase(
        s,
        /제품\s*종류\s*([^\n]{1,70}?)(?=\s+(?:색상|A\/S|가로|써멀유형|용량|팬\s*크기|부가기능)|\n|$)/i,
      ) || ""

    const group =
      phrase(
        s,
        /분류\s*([^\n]{1,45}?)(?=\s+제품\s*종류|\n|$)/i,
      ) || ""

    if (
      /시스템\s*\/\s*케이스용|시스템\s*쿨러|케이스\s*(?:팬|쿨러)|case\s*fan/i.test(
        kind + " " + group,
      )
    ) {
      return deny(
        "case-fan",
        "시스템/케이스 팬은 CPU 쿨러 슬롯에 사용 불가",
      )
    }

    if (
      /RAM\s*쿨러|메모리\s*쿨러/i.test(
        kind,
      )
    ) {
      return deny(
        "ram-cooler",
        "RAM 쿨러는 CPU 쿨러가 아님",
      )
    }

    if (
      /써멀|서멀|그리스|구리스|페이스트|compound|thermal\s*(?:pad|paste|grease)/i.test(
        kind,
      )
    ) {
      return deny(
        "thermal-material",
        "써멀 소모품은 CPU 쿨러가 아님",
      )
    }

    if (
      /방열판|히트싱크|heatsink/i.test(
        kind,
      )
    ) {
      return deny(
        "heatsink",
        "방열판 단품은 CPU 쿨러가 아님",
      )
    }

    if (
      /M\.2\s*호환규격|M\.2\s*방열판\s*타입/i.test(
        s,
      )
    ) {
      return deny(
        "m2-heatsink",
        "SSD M.2 방열판은 CPU 쿨러가 아님",
      )
    }

    if (
      /^(?:시스템|케이스|ram|메모리)\s*(?:팬|쿨러)/i.test(
        name,
      ) ||
      /써멀패드|써멀구리스|써멀컴파운드|열전도\s*패드|라이저|브라켓/i.test(
        name,
      )
    ) {
      return deny(
        "accessory",
        "부품명에 액세서리 유형이 명시됨",
      )
    }

    if (
      /냉각\s*방식\s*수랭/i.test(s) &&
      socketList(s).length
    ) {
      return allow(
        "cpu-liquid-cooler",
      )
    }

    if (
      /냉각\s*방식\s*공랭/i.test(s) &&
      socketList(s).length
    ) {
      return allow(
        "cpu-air-cooler",
      )
    }

    if (
      /제품\s*종류\s*CPU\s*쿨러|분류\s*CPU\s*쿨러/i.test(
        s,
      )
    ) {
      return allow("cpu-cooler")
    }

    if (
      /cpu\s*(?:air|liquid|water)?\s*cooler|\bpeerless\s*assassin\b|\bphantom\s*spirit\b|\bassassin\s*x\b|\bnh-d\d+\b|\bmasterliquid\b/i.test(
        name,
      ) &&
      !/제품\s*종류|분류\s*시스템/i.test(s)
    ) {
      return allow(
        "cpu-cooler-name-fallback",
      )
    }

    return uncertain(
      "CPU 냉각 제품임을 확인할 명시적 근거 없음",
    )
  }

  if (category === "case") {
    if (
      /제품\s*분류\s*액세서리|제품\s*상세\s*분류\s*(?:라이저|케이블|브라켓)/i.test(
        s,
      )
    ) {
      return deny(
        "case-accessory",
        "케이스 액세서리는 케이스 본체가 아님",
      )
    }

    if (
      /제품\s*분류\s*랙마운트|케이스\s*크기\s*랙마운트/i.test(
        s,
      )
    ) {
      return deny(
        "rackmount-case",
        "일반 데스크톱 추천에서 랙마운트 제외",
      )
    }

    // 다나와는 Mini-ITX 본체를 "제품 분류 미니ITX"처럼
    // '케이스'라는 단어 없이 표기하기도 한다.
    // 보드 지원 규격만으로는 케이스의 실제 장착 규격을 확정하지 않는다.
    if (
      /제품\s*분류\s*[^\n]{0,25}케이스/i.test(s) ||
      /제품\s*분류\s*미니\s*-?\s*ITX(?=\s|\(|$)/i.test(s) ||
      /케이스\s*크기\s*(?:미들타워|미니타워|빅타워|슬림|ITX|미니\s*-?\s*ITX)/i.test(s) ||
      (/지원\s*보드\s*규격/i.test(s) &&
        /(?:VGA\s*길이|CPU\s*쿨러\s*높이|파워\s*장착\s*길이)/i.test(s))
    ) {
      return allow("pc-case")
    }

    return uncertain(
      "PC 케이스 본체임을 확인할 분류 정보 없음",
    )
  }

  if (category === "power") {
    if (
      /제품\s*분류\s*(?:UPS|무정전|배터리|어댑터|충전기)/i.test(
        s,
      )
    ) {
      return deny(
        "ups-or-accessory",
        "PC 내부 파워서플라이가 아닌 전원 장치",
      )
    }

    // 제품 종류(적격성)와 정격 출력 존재 여부를 별도로 판정한다.
    // "M-ATX(SFX) 파워" / "Flex-ATX 파워"는 PC용 PSU 규격이다.
    // 전력 수치가 없는 경우에도 유형은 PC PSU일 수 있지만,
    // 나중의 호환성 검증에서는 출력 수치가 없으면 unverified로 처리한다.
    if (
      /제품\s*분류\s*(?:M-?ATX\s*\(\s*SFX\s*\)|Flex-?ATX|SFX-L|SFX|ATX|FLEX|TFX)\s*(?:파워|전원)/i.test(s)
    ) {
      return allow("pc-psu")
    }

    if (
      /\b(?:ATX|SFX|TFX)\b/i.test(
        name,
      ) &&
      /정격\s*출력\s*\d+\s*W/i.test(s)
    ) {
      return allow("pc-psu")
    }

    return uncertain(
      "정격출력과 PC 파워 규격을 확인할 수 없음",
    )
  }

  if (category === "ssd") {
    // 내장형 SSD 분류가 함께 붙어 있어도 컨버터/어댑터 본체는 제외.
    // 실제 데이터: "상세분류 변환 컨버터" (COMS SW519).
    if (
      /(?:상세\s*분류|제품\s*상세\s*분류)\s*(?:변환\s*(?:컨버터|가이드)|어댑터|젠더|케이블|브라켓)/i.test(s) ||
      /(?:SSD|M\.2)\s*(?:to|→|->)\s*(?:SATA|USB|PCIe)\s*(?:변환\s*)?(?:컨버터|어댑터)/i.test(name)
    ) {
      return deny("ssd-accessory", "SSD 변환 컨버터/주변기기 본체")
    }

    if (
      /제품\s*분류\s*외장형|제품분류\s*외장형|외장\s*SSD/i.test(
        s,
      )
    ) {
      return deny(
        "external-ssd",
        "외장 SSD는 내부 시스템 드라이브와 구분",
      )
    }

    if (
      /제품\s*분류\s*SSD\s*\/\s*HDD\s*주변기기|제품분류\s*SSD\s*\/\s*HDD\s*주변기기/i.test(
        s,
      )
    ) {
      return deny(
        "ssd-accessory",
        "SSD/HDD 주변기기는 저장장치 본체가 아님",
      )
    }

    if (
      /제품\s*분류\s*내장형\s*SSD|제품분류\s*내장형\s*SSD|\bM\.2\s*\(?2280\)?/i.test(
        s,
      )
    ) {
      return allow("internal-ssd")
    }

    return uncertain(
      "내장 SSD 여부 확인 불가",
    )
  }

  if (category === "memory") {
    if (
      /사용\s*장치\s*(?:노트북|서버)/i.test(
        s,
      )
    ) {
      return deny(
        "non-desktop-memory",
        "데스크톱 일반 DIMM이 아님",
      )
    }

    if (
      /사용\s*장치\s*데스크탑용|메모리\s*규격\s*(?:DIMM|UDIMM)/i.test(
        s,
      )
    ) {
      return allow(
        "desktop-memory",
      )
    }

    return uncertain(
      "데스크톱 메모리 여부 확인 불가",
    )
  }

  if (category === "mb") {
    if (
      /제품\s*분류\s*임베디드/i.test(s) ||
      /CPU\s*소켓\s*(?:인텔|AMD)?\s*\(\s*CPU\s*내장\s*\)/i.test(s)
    ) {
      return deny("non-modular-motherboard", "일반 조립 PC용 교체형 CPU 메인보드가 아님")
    }

    if (
      /CPU\s*소켓\s*|폼팩터\s*|메모리\s*종류/i.test(
        s,
      )
    ) {
      return allow(
        "motherboard",
      )
    }

    return uncertain(
      "메인보드 상세 규격 없음",
    )
  }

  if (category === "cpu") {
    if (
      /소켓\s*구분|CPU\s*종류/i.test(
        s,
      )
    ) {
      return allow("cpu")
    }

    return uncertain(
      "CPU 정보 부족",
    )
  }

  if (category === "vga") {
    if (
      /칩셋\s*제조사|(?:NVIDIA|AMD)\s*칩셋|메모리\s*종류\s*GDDR/i.test(
        s,
      )
    ) {
      return allow(
        "graphics-card",
      )
    }

    return uncertain(
      "그래픽카드 여부 확인 불가",
    )
  }

  return uncertain(
    "미지원 카테고리",
  )
}

/**
 * 원문 규격 추출의 진입점.
 * 기존 호출 시그니처를 유지한다.
 */
export function normalizeComponent(
  category: BuildCategory,
  c: ComponentLike,
): NormalizedComponent {
  const s = raw(c)
  const o: ExtractedSpecs = {}

  const eligibility =
    typeEligibility(
      category,
      c,
      s,
    )

  // CPU / 메인보드 공통
  if (
    category === "cpu" ||
    category === "mb"
  ) {
    o.socket = phrase(
      s,
      category === "cpu"
        ? /소켓\s*구분\s*(?:인텔|AMD)?\s*\(?소켓\s*([A-Za-z0-9+.-]+)\)?/i
        : /CPU\s*소켓\s*(?:인텔|AMD)?\s*\(?소켓\s*([A-Za-z0-9+.-]+)\)?/i,
    )?.toUpperCase()

    if (
      o.socket &&
      /^\d{4}(?:V\d+)?$/.test(
        o.socket,
      )
    ) {
      o.socket = "LGA" + o.socket
    }

    if (!o.socket) {
      o.socket = socketList(
        s,
      )[0]
    }

    const d = phrase(
      s,
      category === "cpu"
        ? /메모리\s*규격\s*(DDR[345])/i
        : /메모리\s*종류\s*(DDR[345])/i,
    )

    if (d) {
      o.ddr = d.toUpperCase()
    }
  }

  if (category === "cpu") {
    o.cpuBrand = cpuBrand(
      c,
      s,
    )

    o.coreCount = near(
      s,
      /코어\s*수\s*(\d+)\s*코어/i,
    )

    // 원문에 명시된 P/E, 2C+4c, 헥사(6), 듀얼·쿼드 표기만 읽는다.
    // 모델명으로 코어 수를 추정하지 않는다.
    if (o.coreCount === undefined) {
      const expression = phrase(
        s,
        /코어\s*수\s*([^\n]{1,35}?)(?=\s+스레드\s*수|\s+메모리\s*규격|\n|$)/i,
      )
      const pe = expression?.match(/\bP\s*(\d+)\s*\+\s*E\s*(\d+)\s*코어/i)
      const cc = expression?.match(/(\d+)\s*[Cc]\s*\+\s*(\d+)\s*[Cc]\s*코어/i)
      const core = expression?.match(/(?:헥사|옥타|듀얼|쿼드)\s*\(\s*(\d+)\s*\)\s*코어/i)
      const singleP = expression?.match(/\bP\s*(\d+)\s*코어/i)
      const words = expression?.match(/^(듀얼|쿼드|헥사|옥타)\s*코어/i)
      if (pe) o.coreCount = Number(pe[1]) + Number(pe[2])
      else if (cc) o.coreCount = Number(cc[1]) + Number(cc[2])
      else if (core) o.coreCount = Number(core[1])
      else if (singleP) o.coreCount = Number(singleP[1])
      else if (words) o.coreCount = ({듀얼:2,쿼드:4,헥사:6,옥타:8} as Record<string,number>)[words[1]]
    }

    o.threadCount = near(
      s,
      /스레드\s*수\s*(\d+)\s*스레드/i,
    )
    if (o.threadCount === undefined) {
      const split = s.match(/스레드\s*수\s*(\d+)\s*\+\s*(\d+)\s*스레드/i)
      if (split) o.threadCount = Number(split[1]) + Number(split[2])
    }

    o.hasIntegratedGpu =
      integratedGpuStatus(
        s,
      )

    o.cpuTdpW = near(
      s,
      /\bTDP\s*(\d+)\s*W/i,
    )

    if (
      o.cpuTdpW === undefined
    ) {
      o.cpuTdpW = near(
        s,
        /PBP\s*[-–]\s*MTP\s*\d+\s*[-–]\s*(\d+)\s*W/i,
      )
    }
  }

  if (category === "mb") {
    const f = phrase(
      s,
      /폼팩터\s*(?:일반\s*[-–]?\s*|표준\s*[-–]?\s*)?(E-?ATX|M-?ATX|M-?ITX|mini-?ITX|micro-?ATX|ATX|ITX)/i,
    )

    if (f) {
      o.formFactor = factor(
        f,
      )
    }

    o.memorySlots = near(
      s,
      /메모리\s*슬롯\s*(\d+)\s*개/i,
    )

    o.maxMemoryGb = near(
      s,
      /메모리\s*용량\s*최대\s*([\d,]+)\s*GB/i,
    )

    o.m2Slots = near(
      s,
      /\bM\.2\s*(\d+)\s*개/i,
    )
  }

  if (category === "memory") {
    const d = phrase(
      s,
      /제품\s*분류\s*(DDR[345])/i,
    )

    if (d) {
      o.ddr = d.toUpperCase()
    }

    o.capacityGb = near(
      s,
      /메모리\s*용량\s*([\d,]+)\s*GB/i,
    )

    o.moduleCount = near(
      s,
      /램\s*개수\s*(\d+)\s*개/i,
    )

    if (
      o.moduleCount === undefined
    ) {
      o.moduleCount = near(
        s,
        /모듈\s*개수\s*(\d+)\s*개/i,
      )
    }

    if (
      o.moduleCount === undefined
    ) {
      o.moduleCount = near(
        c.name || "",
        /\d+(?:\.\d+)?\s*GB\s*[x×]\s*(\d+)/i,
      )
    }

    o.speedMtS = near(
      s,
      /동작\s*클럭\s*\(\s*대역폭\s*\)\s*([\d,]+)\s*MHz/i,
    )

    if (
      o.speedMtS === undefined
    ) {
      o.speedMtS = near(
        s,
        /(?:동작\s*속도|데이터\s*전송률)\s*([\d,]+)\s*MT\/s/i,
      )
    }
  }

  if (category === "vga") {
    o.gpuLengthMm = near(
      s,
      /가로\s*\(\s*길이\s*\)\s*(\d+(?:\.\d+)?)\s*mm/i,
    )

    o.gpuRecommendedPsuW = near(
      s,
      /권장\s*파워\s*용량\s*정격\s*파워\s*(\d+)\s*W/i,
    )

    o.gpuPowerW = near(
      s,
      /사용\s*전력\s*(\d+)\s*W/i,
    )

    o.vramGb = near(
      s,
      /메모리\s*용량\s*([\d,]+)\s*GB/i,
    )

    if (
      o.vramGb === undefined
    ) {
      o.vramGb = near(
        s,
        /\bVRAM\s*[:：]?\s*([\d,]+)\s*GB/i,
      )
    }

    o.chipsetBrand =
      gpuChipsetBrand(
        s,
      )

    o.gpuModel = phrase(
      s,
      /(?:NVIDIA|AMD|Intel)\s*칩셋\s*([^\n]{1,60}?)(?=\s+(?:인터페이스|권장\s*파워|사용\s*전력|메모리\s*종류|클럭)|\n|$)/i,
    )

    o.gpuThicknessSlots = near(
      s,
      /(?:슬롯\s*두께|두께)\s*(\d+(?:\.\d+)?)\s*슬롯/i,
    )

    // 2단계 최종 보완:
    // 원문 필드 전체가 아니라 실제 커넥터만 저장.
    o.powerConnectors =
      extractGpuPowerConnectors(
        s,
      )
  }

  if (category === "ssd") {
    const cap = s.match(
      /(?:^|\s)용량\s*([\d.]+)\s*(TB|GB)/i,
    )

    if (cap) {
      const size = Number(
        cap[1],
      )

      if (
        Number.isFinite(size) &&
        size > 0
      ) {
        o.capacityGb = Math.round(
          size *
            (
              cap[2].toUpperCase() === "TB"
                ? 1024
                : 1
            ),
        )
      }
    }

    o.pcieGeneration = near(
      s,
      /인터페이스\s*PCIe\s*(\d)(?:\.\d)?/i,
    )

    o.interfaceType = phrase(
      s,
      /폼팩터\s*(M\.2\s*\(?\d+\)?|2\.5인치|SATA)/i,
    )
    if (o.interfaceType === undefined) {
      // 2.5형은 물리적 외형만 나타내므로 전기 인터페이스를 추정하지 않는다.
      // 실제 원문에 "인터페이스 SATA3"가 있는 경우에만 SATA로 명시한다.
      const sata = /(?:^|\s)인터페이스\s*SATA\s*(?:[123]|III|6Gb\/s)?\b/i.test(s)
      if (sata) o.interfaceType = "SATA"
    }

    o.advertisedReadMBps = near(
      s,
      /순차\s*읽기\s*([\d,]+)\s*MB\s*\/\s*s/i,
    )

    o.advertisedWriteMBps = near(
      s,
      /순차\s*쓰기\s*([\d,]+)\s*MB\s*\/\s*s/i,
    )
  }

  if (category === "power") {
    o.psuWatt = near(
      s,
      /정격\s*출력\s*(\d{3,4})\s*W/i,
    )

    o.psuLengthMm = near(
      s,
      /깊이\s*(\d+(?:\.\d+)?)\s*mm/i,
    )

    const p = phrase(
      s,
      /제품\s*분류\s*(M-?ATX\s*\(\s*SFX\s*\)|Flex-?ATX|ATX|SFX-L|SFX|FLEX|TFX)\s*파워/i,
    )

    if (p) {
      const form = p.toUpperCase().replace(/\s/g, "")
      o.psuFormFactor = /M-?ATX\(SFX\)/.test(form)
        ? "SFX"
        : /FLEX-?ATX/.test(form)
          ? "FLEX"
          : form
    }
  }

  if (category === "case") {
    o.supportedMotherboards =
      supportedBoards(
        s,
      )

    o.maxGpuLengthMm = near(
      s,
      /VGA\s*길이\s*(?:최대\s*)?(\d+(?:\.\d+)?)\s*mm/i,
    )

    o.maxCoolerHeightMm = near(
      s,
      /CPU\s*쿨러\s*높이\s*(?:최대\s*)?(\d+(?:\.\d+)?)\s*mm/i,
    )

    o.maxPsuLengthMm = near(
      s,
      /파워\s*장착\s*길이\s*(\d+(?:\.\d+)?)\s*mm/i,
    )

    o.caseSize = phrase(
      s,
      /케이스\s*크기\s*(미들타워|미니타워|빅타워|슬림|미니\s*-?\s*ITX(?:\([^)]*\))?|랙마운트[^\s]*)/i,
    )

    const psu = phrase(
      s,
      /지원\s*파워\s*규격\s*(표준-?ATX|M-?ATX\s*\(\s*SFX\s*\)|SFX-L|SFX|Flex-?ATX|FLEX|TFX|ATX)/i,
    )

    if (psu) {
      const form = psu.toUpperCase().replace(/\s/g, "")
      o.supportedPsuFormFactors = [
        /M-?ATX\(SFX\)/i.test(form) ? "SFX" :
          /FLEX-?ATX/i.test(form) ? "FLEX" :
          form.replace(/^표준-/i, ""),
      ]
    }

    const rs: number[] = []

    for (
      const line of s.split(
        "\n",
      )
    ) {
      for (
        const match of line.matchAll(
          /라디에이터\([^)]*\)\s*최대\s*(\d{3}\s*mm(?:\s*,\s*\d{3}\s*mm)*)/gi,
        )
      ) {
        for (
          const size of match[1].matchAll(
            /(\d{3})\s*mm/gi,
          )
        ) {
          rs.push(
            Number(
              size[1],
            ),
          )
        }
      }
    }

    o.supportedRadiatorClassesMm = [
      ...new Set(rs),
    ]
  }

  if (category === "cooler") {
    o.sockets = socketList(
      s,
    )

    if (
      eligibility.eligible &&
      /냉각\s*방식\s*공랭/i.test(
        s,
      )
    ) {
      o.coolerType = "air"
    }

    if (
      eligibility.eligible &&
      /냉각\s*방식\s*수랭/i.test(
        s,
      )
    ) {
      o.coolerType = "liquid"
    }

    if (
      eligibility.type ===
        "cpu-air-cooler" ||
      eligibility.type ===
        "cpu-cooler" ||
      eligibility.type ===
        "cpu-cooler-name-fallback"
    ) {
      o.coolerHeightMm = near(
        s,
        /(?:^|\n|\s)높이\s*(\d+(?:\.\d+)?)\s*mm/i,
      )
    }

    if (
      eligibility.type ===
      "cpu-liquid-cooler"
    ) {
      const row = near(
        s,
        /라디에이터\s*(\d)\s*열/i,
      )

      if (row) {
        o.radiatorClassMm =
          row * 120
      }

      o.radiatorLengthMm = near(
        s,
        /라디에이터\s*길이\s*(\d+(?:\.\d+)?)\s*mm/i,
      )

      o.radiatorThicknessMm = near(
        s,
        /라디에이터\s*두께\s*(\d+(?:\.\d+)?)\s*mm/i,
      )
    }
  }

  return {
    eligibility,
    specs: o,
  }
}

export function isEligibleComponent(
  category: BuildCategory,
  c: ComponentLike,
): boolean {
  return normalizeComponent(
    category,
    c,
  ).eligibility.eligible
}
