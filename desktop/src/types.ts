export type StyleId = 'editorial' | 'midnight' | 'minimal'
export type ProjectStatus = 'running' | 'completed' | 'failed' | 'cancelled'

export interface Slide {
  name: string
  svg: string
}

export interface Project {
  id: string
  title: string
  status: ProjectStatus
  stage: string
  progress: number
  error?: string
  slides: Slide[]
  created_at: string
  output_name?: string
}

export interface UploadFile {
  name: string
  content_base64: string
  size?: number
}

export interface ApiSettings {
  base_url: string
  model: string
  api_key: string
}

export interface BackendPayload {
  action: 'list' | 'generate' | 'status' | 'cancel' | 'export'
  [key: string]: unknown
}

export interface ExportPayload {
  name: string
  content_base64: string
}
