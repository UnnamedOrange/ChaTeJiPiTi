import type { ImageMediaType } from '../services/api/types.js'
import { throwIfAborted } from './abort.js'

// 外部接口按 base64 内联图片：Anthropic 兼容服务常见的上限是单图 4 MB、单请求 10 MB，
// 长边超过 4096 会被拒绝。统一缩到 2048，并把原文件控制在 3 MB 以内，base64 后约 4 MB。
const MAX_IMAGE_EDGE = 2048
const MAX_IMAGE_BYTES = 3 * 1024 * 1024

const MEDIA_TYPES: ImageMediaType[] = ['image/jpeg', 'image/png', 'image/gif', 'image/webp']

const isMediaType = (type: string): type is ImageMediaType =>
  MEDIA_TYPES.includes(type as ImageMediaType)

const readImage = async (blob: Blob) => {
  const image = new Image()
  const url = URL.createObjectURL(blob)
  try {
    image.src = url
    await image.decode()
    return image
  } finally {
    URL.revokeObjectURL(url)
  }
}

const toBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result)
      resolve(result.slice(result.indexOf(',') + 1))
    }
    reader.onerror = () => reject(reader.error ?? new Error('Cannot read image'))
    reader.readAsDataURL(blob)
  })

const encode = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality))

export type ImagePayload = { mediaType: ImageMediaType; data: string }

/**
 * 把本地图片转成请求里的内联图片：格式受支持、长边与体积都在上限内时保留原件，
 * 否则按长边上限重采样后重新编码；无法解码时返回 null，该图片不进入请求。
 */
export const toImagePayload = async (
  blob: Blob,
  signal?: AbortSignal
): Promise<ImagePayload | null> => {
  throwIfAborted(signal)
  let image: HTMLImageElement
  try {
    image = await readImage(blob)
  } catch {
    return null
  }
  throwIfAborted(signal)
  const longestEdge = Math.max(image.naturalWidth, image.naturalHeight)
  if (isMediaType(blob.type) && longestEdge <= MAX_IMAGE_EDGE && blob.size <= MAX_IMAGE_BYTES) {
    return { mediaType: blob.type, data: await toBase64(blob) }
  }

  // 宽和高乘以同一个比例，横图和竖图都缩到长边上限；极细长图的短边至少保留 1 像素。
  const scale = Math.min(1, MAX_IMAGE_EDGE / longestEdge)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
  try {
    const context = canvas.getContext('2d')
    if (!context) {
      return null
    }
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    // JPEG 和 WebP 沿用原格式，其余用 PNG；动图在这一步只保留一帧。
    const type = isMediaType(blob.type) && blob.type !== 'image/gif' ? blob.type : 'image/png'
    let encoded = await encode(canvas, type, 1)
    if (encoded && encoded.size > MAX_IMAGE_BYTES) {
      encoded = await encode(canvas, 'image/jpeg', 0.85)
    }
    throwIfAborted(signal)
    if (!encoded || !isMediaType(encoded.type)) {
      return null
    }
    return { mediaType: encoded.type, data: await toBase64(encoded) }
  } finally {
    canvas.width = canvas.height = 0
  }
}
