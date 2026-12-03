import { invoke } from '@tauri-apps/api/core'
import type { ApiSettings, BackendPayload, ExportPayload, Project, UploadFile } from './types'

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown
  }
}

const isDesktop = () => typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__)

export const isDesktopApp = isDesktop

function unwrapResponse<T>(response: unknown): T {
  let value = response
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value) as unknown
    } catch {
      throw new Error(typeof response === 'string' && response ? response : 'Phản hồi từ máy chủ không hợp lệ.')
    }
  }

  if (value && typeof value === 'object' && 'ok' in value) {
    const envelope = value as { ok: boolean; data?: T; error?: string }
    if (!envelope.ok) throw new Error(envelope.error || 'Yêu cầu không thành công.')
    return envelope.data as T
  }

  return value as T
}

export async function request<T>(payload: BackendPayload): Promise<T> {
  if (isDesktop()) {
    const response = await invoke<unknown>('backend_request', {
      request: JSON.stringify(payload),
    })
    return unwrapResponse<T>(response)
  }

  const response = await fetch('/api', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const body: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const message = body && typeof body === 'object' && 'error' in body
      ? String((body as { error: unknown }).error)
      : `Máy chủ trả về lỗi ${response.status}.`
    throw new Error(message)
  }
  return unwrapResponse<T>(body)
}

export async function listProjects(): Promise<Project[]> {
  const result = await request<{ projects: Project[] }>({ action: 'list' })
  return result.projects
}

export function generateProject(input: {
  id: string
  title: string
  source: string
  files: UploadFile[]
  slide_count: number
  style: 'editorial' | 'midnight' | 'minimal'
  api: ApiSettings
}): Promise<Project> {
  return request<Project>({ action: 'generate', ...input })
}

export function getProjectStatus(id: string): Promise<Project> {
  return request<Project>({ action: 'status', id })
}

export function cancelProject(id: string): Promise<{ cancelled: boolean }> {
  return request<{ cancelled: boolean }>({ action: 'cancel', id })
}

export function exportProject(id: string): Promise<ExportPayload> {
  return request<ExportPayload>({ action: 'export', id })
}

export async function savePresentation(payload: ExportPayload): Promise<boolean> {
  if (!isDesktop()) return false
  return invoke<boolean>('save_presentation', {
    name: payload.name,
    contentBase64: payload.content_base64,
  })
}

export function toBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))
  }
  return btoa(binary)
}

export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;base64,${toBase64(new TextEncoder().encode(svg))}`
}
