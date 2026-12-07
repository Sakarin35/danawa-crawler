/** Append-only raw crawl output, independent of Firebase or the web app. */
import fs from "fs"
import path from "path"
import { createHash } from "crypto"
import type { ComponentData, ComponentType, ProductListItem } from "./types"

export type CrawlStatus = "complete" | "partial" | "failed"

function normalizedSourceUrl(url: string): string {
  if (!url?.trim()) throw new Error("상품 URL이 없습니다.")
  const parsed = new URL(url, "https://prod.danawa.com")
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("허용되지 않는 상품 URL입니다.")
  const pcode = parsed.searchParams.get("pcode")
  if (pcode && /^[0-9]+$/.test(pcode)) return `danawa-pcode:${pcode}`
  parsed.hash = ""
  for (const k of [...parsed.searchParams.keys()]) {
    if (/^(utm_|ref$|from$)/i.test(k)) parsed.searchParams.delete(k)
  }
  parsed.searchParams.sort()
  return parsed.toString()
}

export function rawSourceKey(category: ComponentType, url: string): string {
  const canonical = normalizedSourceUrl(url)
  return `${category}:${createHash("sha256").update(canonical).digest("hex")}`
}

function assertSafeRunId(runId: string): void {
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(runId)) {
    throw new Error("CRAWL_RUN_ID는 영문·숫자·밑줄·하이픈 1~80자만 허용합니다.")
  }
}

export class RawCrawlStore {
  readonly runDirectory: string
  readonly productsPath: string
  readonly failuresPath: string
  readonly summaryPath: string
  readonly runId: string
  private readonly completed = new Set<string>()

  static fromEnvironment(defaultRunId: string): RawCrawlStore {
    return new RawCrawlStore(process.env.CRAWL_OUTPUT_DIR || path.join(process.cwd(), "crawl-data"), process.env.CRAWL_RUN_ID || defaultRunId)
  }

  constructor(baseDirectory: string, runId: string) {
    assertSafeRunId(runId)
    this.runId = runId
    this.runDirectory = path.join(baseDirectory, runId)
    this.productsPath = path.join(this.runDirectory, "products.jsonl")
    this.failuresPath = path.join(this.runDirectory, "failures.jsonl")
    this.summaryPath = path.join(this.runDirectory, "summary.json")
    fs.mkdirSync(this.runDirectory, { recursive: true })
    if (fs.existsSync(this.productsPath)) {
      const content = fs.readFileSync(this.productsPath, "utf8")
      for (const [index, rawLine] of content.split("\n").entries()) {
        if (!rawLine.trim()) continue
        try {
          const row = JSON.parse(rawLine) as {sourceKey?:unknown,raw?: {specs?:unknown}}
          if (typeof row.sourceKey !== "string" || !row.raw || typeof row.raw.specs !== "string" || !row.raw.specs.trim()) throw new Error("필수 필드 없음")
          this.completed.add(row.sourceKey)
        } catch {
          throw new Error(`기존 products.jsonl ${index + 1}번째 줄 손상. 파일을 백업하고 복구한 후 재개하세요.`)
        }
      }
    }
  }

  hasProduct(category: ComponentType, url: string): boolean {
    return this.completed.has(rawSourceKey(category,url))
  }

  appendProduct(product: ComponentData): boolean {
    const sourceKey = rawSourceKey(product.category, product.url || "")
    if (this.completed.has(sourceKey)) return false
    if (!product.name?.trim() || !Number.isFinite(product.price) || product.price <= 0 || !product.specs?.trim()) {
      throw new Error("상품명·가격·규격을 확인할 수 없어 정상 완료 데이터로 저장하지 않았습니다.")
    }
    const { id: _unstableId, createdAt, ...rest } = product
    const payload = {
      schemaVersion: "raw-crawl-v1",
      source: "danawa",
      sourceKey,
      collectedAt: new Date().toISOString(),
      raw: { ...rest, createdAt: createdAt instanceof Date ? createdAt.toISOString() : createdAt },
    }
    fs.appendFileSync(this.productsPath, JSON.stringify(payload) + "\n", "utf8")
    this.completed.add(sourceKey)
    return true
  }

  appendFailure(category: ComponentType, product: ProductListItem, reason: string, partial?: ComponentData | null): void {
    const detail = partial ? { specs: partial.specs || "", description: partial.description || "", image: partial.image || product.image } : null
    fs.appendFileSync(this.failuresPath, JSON.stringify({ sourceKey: rawSourceKey(category, product.url), category, url: product.url, name: product.name, price: product.price, reason, rawPartial: detail, failedAt: new Date().toISOString() }) + "\n", "utf8")
  }

  writeSummary(summary: {status:CrawlStatus,operations:Record<string,number>,error?:string}): void {
    const tempPath = this.summaryPath + ".tmp"
    fs.writeFileSync(tempPath, JSON.stringify({ runId:this.runId, generatedAt: new Date().toISOString(), ...summary }, null, 2), "utf8")
    fs.renameSync(tempPath,this.summaryPath)
  }
}
