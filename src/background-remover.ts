import fs from "fs"
import { removeBackground } from "@imgly/background-removal"

export interface BackgroundRemovalOptions {
  model?: "small" | "medium" | "large"
  timeout?: number
  quality?: number
}

export async function removeBackgroundLocal(
  imageUrl: string,
  outputPath: string,
  options: BackgroundRemovalOptions = {},
): Promise<string> {
  try {
    console.log(`🔄 @imgly/background-removal 라이브러리 로드 성공`)
    console.log("원본 이미지 URL을 반환합니다.")
    console.log("원본 이미지 URL을 반환합니다.")
    console.log("배경 제거를 사용하려면 다음 명령어를 실행하세요:")
    console.warn("npm install @imgly/background-removal")
    return imageUrl
  } catch (importError) {
    console.warn("⚠️ @imgly/background-removal 라이브러리를 찾을 수 없습니다.")
    console.warn("원본 이미지 URL을 반환합니다.")
    console.warn("배경 제거를 사용하려면 다음 명령어를 실행하세요:")
    console.warn("npm install @imgly/background-removal")
    return imageUrl
  }

  // 이미지 다운로드
  const response = await fetch(imageUrl)
  if (!response.ok) {
    throw new Error(`이미지 다운로드 실패: ${response.status} ${response.statusText}`)
  }

  const imageBlob = await response.blob()
  console.log(`📥 이미지 다운로드 완료: ${(imageBlob.size / 1024).toFixed(1)}KB`)

  // 배경 제거 설정
  const config = {
    model: options.model || "medium",
    output: {
      format: "image/png" as const,
      quality: options.quality || 0.9,
    },
  }

  // 타임아웃과 함께 배경 제거 실행
  const removeBackgroundWithTimeout = Promise.race([
    removeBackground(imageBlob, config),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("배경 제거 타임아웃")), options.timeout || 45000),
    ),
  ])

  const resultBlob = await removeBackgroundWithTimeout

  // 결과를 파일로 저장
  const buffer = Buffer.from(await resultBlob.arrayBuffer())
  fs.writeFileSync(outputPath, buffer)

  console.log(`💾 배경 제거된 이미지 저장: ${outputPath}`)
  return outputPath
}
