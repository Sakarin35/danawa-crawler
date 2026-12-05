import { Builder, By, type WebDriver } from "selenium-webdriver"
import chrome from "selenium-webdriver/chrome"
import fs from "fs"
import path from "path"
import { initFirebase, saveComponentData, initializeCrawledComponents } from "./firebase-utils"
import { CATEGORY_URLS, CRAWL_CONFIG } from "./config"
import { removeBackgroundLocal, type BackgroundRemovalOptions } from "./background-remover"
import type { ComponentType, ProductListItem, ProductDetails, ComponentData } from "./types"

// 디버그 디렉토리 생성
const DEBUG_DIR = path.join(__dirname, "../../debug")
if (!fs.existsSync(DEBUG_DIR)) {
  fs.mkdirSync(DEBUG_DIR, { recursive: true })
}

// 이미지 크기 조정 함수
function adjustImageSize(imageUrl: string, targetSize: number): string {
  if (!imageUrl) return imageUrl

  // 다나와 이미지 URL 패턴에 따라 크기 조정
  const sizePattern = /\/\d+_\d+_\//
  const newSizePattern = `/${targetSize}_${targetSize}_/`

  if (sizePattern.test(imageUrl)) {
    return imageUrl.replace(sizePattern, newSizePattern)
  }

  return imageUrl
}

// 이미지 처리 함수 (크기 조정 + 배경 제거)
async function processProductImage(
  imageUrl: string,
  productName: string,
  category: string,
  index: number,
): Promise<{ original: string; processed?: string; error?: string }> {
  try {
    // 안전한 파일명 생성
    const safeFileName = `${index + 1}_${productName.replace(/[\\/:*?"<>|]/g, "_").substring(0, 30)}`
    const categoryDir = path.join(DEBUG_DIR, category)

    // 디렉토리 생성
    if (!fs.existsSync(categoryDir)) {
      fs.mkdirSync(categoryDir, { recursive: true })
    }

    const result = {
      original: imageUrl,
      processed: undefined as string | undefined,
      error: undefined as string | undefined,
    }

    // 배경 제거가 활성화된 경우
    if (process.env.ENABLE_BG_REMOVAL === "true") {
      try {
        const processedPath = path.join(categoryDir, `${safeFileName}_nobg.png`)

        // 배경 제거 옵션 설정
        const bgOptions: BackgroundRemovalOptions = {
          model: "medium", // small, medium, large 중 선택
          timeout: 45000, // 45초 타임아웃
          quality: 0.9,
        }

        console.log(`🎨 배경 제거 시작: ${productName}`)
        const processedImagePath = await removeBackgroundLocal(imageUrl, processedPath, bgOptions)
        result.processed = processedImagePath
        console.log(`✅ 배경 제거 완료: ${productName}`)
      } catch (error) {
        const errorMsg = error instanceof Error ? error.message : String(error)
        console.error(`❌ 배경 제거 실패 (${productName}):`, errorMsg)
        result.error = errorMsg
      }
    }

    return result
  } catch (error) {
    console.error("이미지 처리 실패:", error)
    return {
      original: imageUrl,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

// 스크린샷 저장 함수
async function takeScreenshot(driver: WebDriver, filePath: string): Promise<void> {
  try {
    const screenshot = await driver.takeScreenshot()
    fs.writeFileSync(filePath, screenshot, "base64")
    console.log(`📸 스크린샷 저장: ${filePath}`)
  } catch (error) {
    console.error("스크린샷 저장 실패:", error)
  }
}

// 제품 상세 정보 추출 함수 (배경 제거 포함)
async function extractProductDetailsWithBgRemoval(
  driver: WebDriver,
  product: ProductListItem,
  categoryDir: string,
  index: number,
  category: ComponentType,
): Promise<ComponentData | null> {
  console.log(`[${index + 1}] ${product.name} 상세 정보 추출 중...`)

  try {
    // 새 탭에서 상세 페이지 열기
    await driver.executeScript("window.open(arguments[0]);", product.url)

    // 새 탭으로 전환
    const tabs = await driver.getAllWindowHandles()
    await driver.switchTo().window(tabs[1])

    // 상세 페이지가 완전히 로드될 때까지 추가 대기
    await driver.sleep(2000)

    // 디버깅을 위한 스크린샷 저장
    await takeScreenshot(driver, path.join(categoryDir, `detail-${index + 1}.png`))

    // 원본 이미지 URL 추출
    const originalImageUrl = await driver.executeScript<string | null>(() => {
      const imageSelectors = [
        ".detail_view .photo_w img",
        ".thumb_area img",
        ".detail_view img",
        ".product_img img",
        ".photo_w img",
        '[class*="photo"] img',
        '[class*="detail"] img',
        '[class*="product"] img',
      ]

      for (const selector of imageSelectors) {
        const imgElement = document.querySelector(selector) as HTMLImageElement | null
        if (imgElement) {
          const src = imgElement.getAttribute("src")
          if (src) return src

          const dataSrc = imgElement.getAttribute("data-src")
          if (dataSrc) return dataSrc
        }
      }

      return null
    })

    // 이미지 크기 조정 (500px로)
    const imageUrl = adjustImageSize(originalImageUrl || product.image, 500)

    // 이미지 처리 (크기 조정 + 배경 제거)
    const processedImages = await processProductImage(imageUrl, product.name, category, index)

    // 배경 제거된 이미지가 있으면 사용, 없으면 원본 사용
    const finalImageUrl = processedImages.processed || processedImages.original

    // 제품 상세 정보 추출
    const details = await driver.executeScript<ProductDetails>(() => {
      let specs = ""
      const specElements = document.querySelectorAll(".spec_list li")
      specElements.forEach((el: Element) => {
        specs += el.textContent?.trim() + "\n"
      })

      let description = ""
      const descElements = document.querySelectorAll(".detail_cont, .detail_view, .prod_detail_view")
      descElements.forEach((el: Element) => {
        description += el.textContent?.trim() + "\n"
      })

      return {
        specs: specs.trim(),
        description: description.trim(),
      }
    })

    // 컴포넌트 데이터 생성
    const componentData: ComponentData = {
      id: `${category}-${Date.now()}-${index}`,
      name: product.name,
      price: product.price,
      image: finalImageUrl,
      originalImage: processedImages.original, // 원본 이미지도 저장
      description: details.description,
      specs: details.specs,
      url: product.url,
      category: category,
      createdAt: new Date(),
      // 배경 제거 관련 메타데이터 추가
      backgroundRemoved: !!processedImages.processed,
      processingError: processedImages.error,
    }

    // 탭 닫기 및 원래 탭으로 돌아가기
    await driver.close()
    await driver.switchTo().window(tabs[0])

    return componentData
  } catch (error) {
    console.error(`상품 상세 정보 추출 실패: ${product.name}`, error)

    // 오류 발생 시 열린 탭 정리
    const tabs = await driver.getAllWindowHandles()
    if (tabs.length > 1) {
      await driver.switchTo().window(tabs[1])
      await driver.close()
      await driver.switchTo().window(tabs[0])
    }

    return null
  }
}

// 메인 크롤링 함수 (배경 제거 포함)
export async function crawlDanawaWithBgRemoval(): Promise<void> {
  console.log("🚀 다나와 크롤링 시작 (배경 제거 포함)...")

  // 환경 변수 확인
  const bgRemovalEnabled = process.env.ENABLE_BG_REMOVAL === "true"
  console.log(`🎨 배경 제거 기능: ${bgRemovalEnabled ? "활성화" : "비활성화"}`)

  // Firebase 초기화 확인
  if (!initFirebase()) {
    console.error("Firebase 초기화 실패. 크롤링을 중단합니다.")
    return
  }

  // crawled_components 컬렉션 초기화
  await initializeCrawledComponents()

  // Selenium 설정
  const options = new chrome.Options()
  if (CRAWL_CONFIG.HEADLESS) {
    options.addArguments("--headless=new")
  }

  options.addArguments("--window-size=1920,1080")
  options.addArguments("--no-sandbox")
  options.addArguments("--disable-dev-shm-usage")
  options.addArguments(`--user-agent=${CRAWL_CONFIG.USER_AGENT}`)

  const driver = await new Builder().forBrowser("chrome").setChromeOptions(options).build()

  try {
    // 각 컴포넌트 타입별로 크롤링
    for (const [category, baseUrl] of Object.entries(CATEGORY_URLS) as [ComponentType, string][]) {
      console.log(`\n=== ${category.toUpperCase()} 카테고리 크롤링 시작 ===`)

      // 디버그 디렉토리 생성
      const categoryDebugDir = path.join(DEBUG_DIR, category)
      if (!fs.existsSync(categoryDebugDir)) {
        fs.mkdirSync(categoryDebugDir, { recursive: true })
      }

      // 모든 제품 목록 저장 배열
      const allProducts: ProductListItem[] = []

      // 페이지 번호
      let pageNum = 1
      let hasNextPage = true

      // 첫 페이지 로드
      await driver.get(baseUrl)
      await driver.sleep(3000)

      // 페이지별로 크롤링
      while (hasNextPage && pageNum <= CRAWL_CONFIG.MAX_PAGES) {
        console.log(`📄 ${category} 카테고리 ${pageNum}페이지 크롤링 중...`)

        // 쿠키 동의 처리
        try {
          const cookieButton = await driver.findElements(By.css(".btn_close_cookie_confirm"))
          if (cookieButton.length > 0) {
            await cookieButton[0].click()
            await driver.sleep(1000)
          }
        } catch (error) {
          // 쿠키 버튼이 없는 경우 무시
        }

        // 디버깅을 위한 스크린샷 저장
        await takeScreenshot(driver, path.join(categoryDebugDir, `page-${pageNum}.png`))

        // 제품 목록 추출
        const products = await driver.executeScript<ProductListItem[]>(() => {
          const items: Array<{
            name: string
            price: number
            image: string
            url: string
          }> = []

          const productElements = document.querySelectorAll(".product_list > li.prod_item")

          productElements.forEach((element: Element) => {
            try {
              const nameElement = element.querySelector(".prod_name a") as HTMLAnchorElement | null
              if (!nameElement) return

              const name = nameElement.textContent?.trim() || ""
              const url = nameElement.getAttribute("href") || ""

              const priceElement = element.querySelector(".price_sect .price_sect_right .rank_one .num")
              const priceText = priceElement?.textContent?.replace(/[^\d]/g, "") || "0"
              const price = Number.parseInt(priceText, 10) || 0

              const imageElement = element.querySelector(".thumb_image img") as HTMLImageElement | null
              const image =
                imageElement?.getAttribute("src") ||
                imageElement?.getAttribute("data-original") ||
                imageElement?.getAttribute("data-src") ||
                ""

              if (name && url && price > 0) {
                items.push({ name, price, image, url })
              }
            } catch (error) {
              console.error("제품 정보 추출 중 오류 발생")
            }
          })

          return items
        })

        console.log(`📦 ${products.length}개의 제품 발견 (총 ${allProducts.length + products.length}개)`)
        allProducts.push(...products)

        // 다음 페이지 확인 및 클릭
        try {
          const nextPageElements = await driver.findElements(By.css(".num.now + .num, .num.now + .num_next, .num_next"))

          if (nextPageElements.length > 0) {
            await nextPageElements[0].click()
            await driver.sleep(3000)
            pageNum++
          } else {
            console.log(`📄 ${category} 카테고리의 마지막 페이지에 도달했습니다.`)
            hasNextPage = false
          }
        } catch (error) {
          console.error("다음 페이지 이동 중 오류 발생:", error)
          hasNextPage = false
        }
      }

      console.log(`📊 ${category} 카테고리에서 총 ${allProducts.length}개의 제품을 발견했습니다.`)

      // 각 제품의 상세 정보 크롤링 및 저장 (배경 제거 포함)
      let successCount = 0
      let failCount = 0

      for (let i = 0; i < allProducts.length; i++) {
        const product = allProducts[i]

        const componentData = await extractProductDetailsWithBgRemoval(driver, product, categoryDebugDir, i, category)

        if (componentData) {
          // Firebase와 텍스트 파일에 저장
          await saveComponentData(componentData, DEBUG_DIR)
          successCount++
        } else {
          failCount++
        }

        // 제품 간 딜레이 (배경 제거 시 더 긴 딜레이)
        const delay = bgRemovalEnabled ? CRAWL_CONFIG.PRODUCT_DELAY * 2 : CRAWL_CONFIG.PRODUCT_DELAY
        await driver.sleep(delay)
      }

      console.log(`✅ ${category.toUpperCase()} 카테고리 완료: 성공 ${successCount}개, 실패 ${failCount}개\n`)
    }
  } catch (error) {
    console.error("크롤링 중 오류 발생:", error)
  } finally {
    // 브라우저 닫기
    await driver.quit()
    console.log("🎉 크롤링 완료!")
  }
}
