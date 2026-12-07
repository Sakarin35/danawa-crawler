import "dotenv/config"
import { crawlDanawa } from "./crawler"

// 메인 함수
async function main() {
  console.log("다나와 크롤러 시작...")

  try {
    // 크롤링 실행
    await crawlDanawa()
    console.log("크롤링 완료!")
  } catch (error) {
    console.error("크롤링 중 오류 발생:", error)
    process.exitCode = 1
  }
}

// 프로그램 실행
main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
