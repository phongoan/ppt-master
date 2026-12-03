import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent, type KeyboardEvent } from 'react'
import {
  AlertCircle,
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  CircleHelp,
  Clock3,
  FileText,
  FolderOpen,
  KeyRound,
  Layers3,
  LoaderCircle,
  LockKeyhole,
  Plus,
  Presentation,
  RotateCw,
  Settings2,
  Sparkles,
  Upload,
  X,
} from 'lucide-react'
import {
  cancelProject,
  exportProject,
  generateProject,
  getProjectStatus,
  isDesktopApp,
  listProjects,
  savePresentation,
  svgDataUrl,
  toBase64,
} from './api'
import type { ApiSettings, Project, StyleId, UploadFile } from './types'

const styleOptions: { id: StyleId; name: string; detail: string; mark: string }[] = [
  { id: 'editorial', name: 'Biên tập', detail: 'Ấm áp, giàu nhịp điệu', mark: 'Aa' },
  { id: 'midnight', name: 'Nửa đêm', detail: 'Tương phản, hiện đại', mark: '✳' },
  { id: 'minimal', name: 'Tối giản', detail: 'Thoáng, tập trung', mark: '—' },
]
const MAX_FILES = 10
const MAX_FILE_BYTES = 8_000_000
const MAX_TOTAL_FILE_BYTES = 16_000_000

const initialSettings = (): Omit<ApiSettings, 'api_key'> => {
  try {
    return {
      base_url: localStorage.getItem('ppt-master.api.base-url') ?? 'https://api.openai.com/v1',
      model: localStorage.getItem('ppt-master.api.model') ?? 'gpt-4o',
    }
  } catch {
    return { base_url: 'https://api.openai.com/v1', model: 'gpt-4o' }
  }
}

function formatDate(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Vừa tạo'
  return new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: 'short' }).format(date)
}

function fileLabel(name: string): string {
  return name.split('.').pop()?.toUpperCase() || 'TỆP'
}

async function encodeFile(file: File): Promise<UploadFile> {
  return {
    name: file.name,
    content_base64: toBase64(new Uint8Array(await file.arrayBuffer())),
    size: file.size,
  }
}

function stageLabel(stage: string): string {
  const labels: Record<string, string> = {
    preparing: 'Đang chuẩn bị nội dung',
    authoring: 'Đang thiết kế trang chiếu',
    checking: 'Đang kiểm tra chất lượng',
    repairing: 'Đang hiệu chỉnh trang chiếu',
    exporting: 'Đang tạo tệp PowerPoint',
    interrupted: 'Tác vụ bị gián đoạn',
    failed: 'Không thể hoàn tất',
    cancelled: 'Đã dừng',
    completed: 'Hoàn tất',
  }
  return labels[stage] || 'Đang xử lý'
}

function statusLabel(project: Project): string {
  if (project.status === 'running') return stageLabel(project.stage)
  if (project.status === 'completed') return 'Hoàn tất'
  if (project.status === 'cancelled') return 'Đã dừng'
  return 'Có lỗi'
}

function isTerminal(project: Project): boolean {
  return project.status !== 'running'
}

function isProjectNotFound(error: unknown): boolean {
  return error instanceof Error && /project was not found/i.test(error.message)
}

export default function App() {
  const [projects, setProjects] = useState<Project[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [backendError, setBackendError] = useState('')
  const [loadingProjects, setLoadingProjects] = useState(true)
  const [settings, setSettings] = useState(initialSettings)
  const [apiKey, setApiKey] = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [showKey, setShowKey] = useState(false)
  const [title, setTitle] = useState('')
  const [source, setSource] = useState('')
  const [files, setFiles] = useState<UploadFile[]>([])
  const [slideCount, setSlideCount] = useState(6)
  const [style, setStyle] = useState<StyleId>('editorial')
  const [isDragging, setIsDragging] = useState(false)
  const [consentOpen, setConsentOpen] = useState(false)
  const [consentChecked, setConsentChecked] = useState(false)
  const [isGenerating, setIsGenerating] = useState(false)
  const [isCancelling, setIsCancelling] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [workspaceError, setWorkspaceError] = useState('')
  const [notice, setNotice] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const activeRun = useRef<string | null>(null)
  const pendingCancel = useRef<string | null>(null)
  const uploadReservations = useRef(new Map<string, number>())
  const uploadSequence = useRef(0)

  const selectedProject = projects.find((project) => project.id === selectedId) ?? null
  const words = source.trim() ? source.trim().split(/\s+/).length : 0
  const characters = source.length

  const refreshProjects = useCallback(async (quiet = false) => {
    if (!quiet) setLoadingProjects(true)
    setBackendError('')
    try {
      const nextProjects = await listProjects()
      setProjects(nextProjects.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)))
    } catch (error) {
      setBackendError(error instanceof Error ? error.message : 'Không thể kết nối dịch vụ.')
    } finally {
      setLoadingProjects(false)
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    void refreshProjects()
  }, [refreshProjects])

  useEffect(() => {
    try {
      localStorage.setItem('ppt-master.api.base-url', settings.base_url)
      localStorage.setItem('ppt-master.api.model', settings.model)
    } catch {
      // Browser privacy settings may disable local storage.
    }
  }, [settings.base_url, settings.model])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 3600)
    return () => window.clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    if (!consentOpen && !settingsOpen) return
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setConsentOpen(false)
        setSettingsOpen(false)
      }
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [consentOpen, settingsOpen])

  useEffect(() => {
    const startNewDeck = (event: globalThis.KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'n') {
        event.preventDefault()
        resetWorkspace()
      }
    }
    window.addEventListener('keydown', startNewDeck)
    return () => window.removeEventListener('keydown', startNewDeck)
  }, [])

  const updateProject = (next: Project) => {
    setProjects((current) => {
      const exists = current.some((project) => project.id === next.id)
      const updated = exists
        ? current.map((project) => project.id === next.id ? next : project)
        : [next, ...current]
      return updated.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    })
  }

  const resetWorkspace = () => {
    uploadSequence.current += 1
    uploadReservations.current.clear()
    setSelectedId(null)
    setTitle('')
    setSource('')
    setFiles([])
    setStyle('editorial')
    setSlideCount(6)
    setWorkspaceError('')
  }

  const addFiles = async (incoming: FileList | File[]) => {
    const supported = Array.from(incoming).filter((file) => /\.(txt|md|docx)$/i.test(file.name))
    const reservations = uploadReservations.current
    const existingNames = new Set([...files.map((file) => file.name), ...reservations.keys()])
    const candidates = supported.filter((file) => !existingNames.has(file.name))

    if (supported.length !== incoming.length) setWorkspaceError('Chỉ nhận tệp .txt, .md hoặc .docx.')
    else setWorkspaceError('')
    if (candidates.length === 0) return

    if (candidates.some((file) => file.size > MAX_FILE_BYTES)) {
      setWorkspaceError('Mỗi tệp phải nhỏ hơn 8 MB. Tệp quá lớn chưa được đọc hoặc tải lên.')
      return
    }
    if (files.length + reservations.size + candidates.length > MAX_FILES) {
      setWorkspaceError('Tối đa 10 tệp cho mỗi bài thuyết trình.')
      return
    }
    const totalBytes = files.reduce((total, file) => total + (file.size ?? 0), 0)
      + [...reservations.values()].reduce((total, size) => total + size, 0)
      + candidates.reduce((total, file) => total + file.size, 0)
    if (totalBytes > MAX_TOTAL_FILE_BYTES) {
      setWorkspaceError('Tổng dung lượng tài liệu không được vượt quá 16 MB. Tệp mới chưa được đọc hoặc tải lên.')
      return
    }
    const sequence = uploadSequence.current
    candidates.forEach((file) => reservations.set(file.name, file.size))
    try {
      const newFiles = await Promise.all(candidates.map(encodeFile))
      if (sequence === uploadSequence.current) {
        setFiles((current) => {
          const names = new Set(current.map((file) => file.name))
          return [...current, ...newFiles.filter((file) => !names.has(file.name))]
        })
      }
    } catch {
      if (sequence === uploadSequence.current) setWorkspaceError('Không thể đọc một trong các tệp đã chọn.')
    } finally {
      if (sequence === uploadSequence.current) {
        candidates.forEach((file) => reservations.delete(file.name))
      }
    }
  }

  const onFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    if (event.target.files) void addFiles(event.target.files)
    event.target.value = ''
  }

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setIsDragging(false)
    void addFiles(event.dataTransfer.files)
  }

  const beginGeneration = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (isGenerating) return
    setWorkspaceError('')
    if (!title.trim()) {
      setWorkspaceError('Hãy đặt tên cho bài thuyết trình trước nhé.')
      return
    }
    if (!source.trim() && files.length === 0) {
      setWorkspaceError('Thêm nội dung hoặc tải lên tài liệu để bắt đầu.')
      return
    }
    if (!settings.base_url.trim() || !settings.model.trim() || !apiKey.trim()) {
      setSettingsOpen(true)
      setWorkspaceError('Cần cấu hình URL, model và API key trước khi tạo.')
      return
    }
    setConsentChecked(false)
    setConsentOpen(true)
  }

  const runGeneration = async () => {
    setConsentOpen(false)
    setWorkspaceError('')
    setIsGenerating(true)
    setIsCancelling(false)
    const id = crypto.randomUUID()
    activeRun.current = id
    pendingCancel.current = null
    setSelectedId(id)

    let current: Project | null = null
    const generationRequestState: {
      response: Project | null
      error: unknown
      settled: boolean
    } = { response: null, error: null, settled: false }
    const generateRequest = generateProject({
      id,
      title: title.trim(),
      source: source.trim(),
      files: files.map(({ name, content_base64 }) => ({ name, content_base64 })),
      slide_count: slideCount,
      style,
      api: { ...settings, api_key: apiKey },
    }).then((project) => {
      generationRequestState.response = project
      generationRequestState.settled = true
      if (isTerminal(project)) {
        current = project
        updateProject(project)
      } else if (activeRun.current === id && !current) {
        updateProject(project)
      }
    }, (error: unknown) => {
      generationRequestState.error = error
      generationRequestState.settled = true
    })

    try {
      while (activeRun.current === id) {
        if (generationRequestState.response && isTerminal(generationRequestState.response)) {
          current = generationRequestState.response
          updateProject(current)
          break
        }

        try {
          current = await getProjectStatus(id)
          if (isDesktopApp() && isTerminal(current) && !generationRequestState.settled) {
            await generateRequest
            if (generationRequestState.response) {
              current = generationRequestState.response
            } else {
              throw generationRequestState.error ?? new Error('Không thể hoàn tất yêu cầu tạo.')
            }
          }
          updateProject(current)
          if (pendingCancel.current === id && current.status === 'running') {
            try {
              await cancelProject(id)
              pendingCancel.current = null
              setNotice('Đã gửi yêu cầu dừng tạo.')
            } catch (error) {
              if (!isProjectNotFound(error)) throw error
            }
          }
        } catch (error) {
          const notFound = isProjectNotFound(error)
          if (!notFound && generationRequestState.settled) {
            if (generationRequestState.response?.status === 'running') throw error
            throw generationRequestState.error ?? error
          }
          if (notFound && generationRequestState.settled && !generationRequestState.response) {
            throw generationRequestState.error ?? error
          }
        }

        if (current && isTerminal(current)) break
        if (activeRun.current !== id) break
        await new Promise((resolve) => window.setTimeout(resolve, 1000))
      }
      if (activeRun.current === id) {
        if (current?.status === 'completed') setNotice('Bài thuyết trình đã sẵn sàng.')
        activeRun.current = null
        pendingCancel.current = null
        setIsGenerating(false)
        setIsCancelling(false)
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Không thể tạo bài thuyết trình.'
      setWorkspaceError(message)
      if (activeRun.current === id) {
        setProjects((current) => current.map((project) => project.id === id && project.status === 'running'
          ? { ...project, status: 'failed', error: message }
          : project))
        activeRun.current = null
        pendingCancel.current = null
        setIsGenerating(false)
        setIsCancelling(false)
      }
    }
    void generateRequest
  }

  const stopGeneration = async (projectId?: string) => {
    const id = projectId ?? activeRun.current
    if (!id || isCancelling) return
    setIsCancelling(true)
    try {
      const result = await cancelProject(id)
      if (result.cancelled) pendingCancel.current = null
      if (id !== activeRun.current) {
        if (result.cancelled) {
          setProjects((current) => current.map((project) => project.id === id && project.status === 'running'
            ? { ...project, status: 'cancelled', stage: 'Đã dừng' }
            : project))
        }
        setIsCancelling(false)
      }
      setNotice('Đã gửi yêu cầu dừng tạo.')
    } catch (error) {
      if (isProjectNotFound(error) && id === activeRun.current) {
        pendingCancel.current = id
        setNotice('Đang chờ dự án khởi tạo để gửi yêu cầu dừng.')
        return
      }
      setWorkspaceError(error instanceof Error ? error.message : 'Không thể dừng tiến trình.')
      setIsCancelling(false)
    }
  }

  const downloadProject = async () => {
    if (!selectedProject || selectedProject.status !== 'completed') return
    setExporting(true)
    setWorkspaceError('')
    try {
      const file = await exportProject(selectedProject.id)
      const saved = await savePresentation(file)
      if (saved) {
        setNotice('Đã lưu bài thuyết trình.')
      } else if (typeof window.__TAURI_INTERNALS__ === 'undefined') {
        const bytes = Uint8Array.from(atob(file.content_base64), (char) => char.charCodeAt(0))
        const url = URL.createObjectURL(new Blob([bytes], {
          type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        }))
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = file.name || `${selectedProject.title}.pptx`
        anchor.click()
        window.setTimeout(() => URL.revokeObjectURL(url), 1000)
        setNotice('Đang tải bài thuyết trình xuống.')
      } else {
        setNotice('Đã hủy lưu tệp.')
      }
    } catch (error) {
      setWorkspaceError(error instanceof Error ? error.message : 'Không thể xuất tệp PPTX.')
    } finally {
      setExporting(false)
    }
  }

  const submitSettings = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!settings.base_url.trim() || !settings.model.trim()) return
    setSettingsOpen(false)
    setNotice('Đã lưu cấu hình kết nối trên thiết bị.')
  }

  const onComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault()
      event.currentTarget.form?.requestSubmit()
    }
  }

  const statusText = selectedProject ? statusLabel(selectedProject) : ''

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#home" onClick={(event) => { event.preventDefault(); resetWorkspace() }} aria-label="PPT Master — trang chủ">
          <span className="brand-mark"><Layers3 size={20} strokeWidth={2.2} /></span>
          <span className="brand-name">ppt<span>master</span></span>
        </a>

        <button className="new-deck-button" onClick={resetWorkspace} type="button">
          <Plus size={17} /> <span>Tạo bài mới</span><kbd>Ctrl N</kbd>
        </button>

        <div className="sidebar-section">
          <div className="section-heading">
            <span>Gần đây</span>
            <button className="icon-button tiny" type="button" aria-label="Làm mới danh sách" onClick={() => { setRefreshing(true); void refreshProjects(true) }} disabled={refreshing}>
              <RotateCw size={14} className={refreshing ? 'spin' : ''} />
            </button>
          </div>
          {loadingProjects ? (
            <div className="history-loading"><LoaderCircle size={15} className="spin" /> Đang tải…</div>
          ) : projects.length === 0 ? (
            <p className="history-empty">Bài thuyết trình của bạn sẽ xuất hiện ở đây.</p>
          ) : (
            <nav className="history-list" aria-label="Bài thuyết trình gần đây">
              {projects.map((project) => (
                <button
                  className={`history-item ${selectedId === project.id ? 'selected' : ''}`}
                  key={project.id}
                  onClick={() => { setSelectedId(project.id); setWorkspaceError('') }}
                  type="button"
                >
                  <span className={`history-icon status-${project.status}`}><Presentation size={15} /></span>
                  <span className="history-copy">
                    <span className="history-title">{project.title}</span>
                    <span className="history-meta">{formatDate(project.created_at)} <i /> {statusLabel(project)}</span>
                  </span>
                </button>
              ))}
            </nav>
          )}
        </div>

        <div className="sidebar-bottom">
          <div className="sidebar-note"><Sparkles size={15} /><span>Mỗi trang chiếu đều có thể chỉnh sửa trong PowerPoint.</span></div>
          <div className="profile-row">
            <span className="avatar">P</span>
            <span className="profile-copy"><strong>Không gian cá nhân</strong><small>Bản xem trước</small></span>
            <ChevronDown size={15} className="profile-chevron" />
          </div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumbs"><span>Không gian làm việc</span><span className="crumb-slash">/</span><strong>{selectedProject?.title || 'Bài thuyết trình mới'}</strong></div>
          <div className="topbar-actions">
            {backendError && <span className="connection-pill"><span /> Chưa kết nối</span>}
            <button className="settings-button" type="button" onClick={() => setSettingsOpen(true)}>
              <KeyRound size={15} /><span>Thiết lập API</span>
            </button>
            {selectedProject?.status === 'completed' && (
              <button className="export-button" type="button" onClick={() => void downloadProject()} disabled={exporting}>
                {exporting ? <LoaderCircle size={16} className="spin" /> : <ArrowDownToLine size={16} />}
                <span>{exporting ? 'Đang xuất…' : 'Xuất PPTX'}</span>
              </button>
            )}
          </div>
        </header>

        <div className="main-scroll">
          {selectedProject ? (
            <section className="project-view">
              <div className="project-heading">
                <div>
                  <button className="back-link" type="button" onClick={resetWorkspace}><ArrowLeft size={14} /> Bài mới</button>
                  <div className="project-title-line">
                    <h1>{selectedProject.title}</h1>
                    <span className={`project-status status-text-${selectedProject.status}`}><span />{statusText}</span>
                  </div>
                  <p className="project-subtitle">{selectedProject.status === 'completed' ? `${selectedProject.slides.length} trang chiếu · ${formatDate(selectedProject.created_at)}` : stageLabel(selectedProject.stage)}</p>
                </div>
                {selectedProject.status === 'completed' && (
                  <button className="export-button project-export" type="button" onClick={() => void downloadProject()} disabled={exporting}>
                    <ArrowDownToLine size={16} /> Xuất PPTX
                  </button>
                )}
              </div>

              {selectedProject.status === 'running' && (
                <div className="progress-card">
                  <div className="progress-topline"><span><LoaderCircle size={16} className="spin" /> {stageLabel(selectedProject.stage)}</span><strong>{Math.round(selectedProject.progress)}%</strong></div>
                  <div className="progress-track"><span style={{ width: `${Math.min(100, Math.max(0, selectedProject.progress))}%` }} /></div>
                  <div className="progress-foot"><span>Quá trình này có thể mất một chút thời gian.</span><button type="button" onClick={() => void stopGeneration(selectedProject.id)} disabled={isCancelling}>{isCancelling ? 'Đang dừng…' : 'Hủy tạo'}</button></div>
                </div>
              )}

              {selectedProject.status === 'failed' && (
                <div className="error-card"><AlertCircle size={18} /><div><strong>Chưa thể tạo bài thuyết trình</strong><p>{selectedProject.error || 'Đã xảy ra lỗi không xác định.'}</p></div></div>
              )}

              {selectedProject.status === 'cancelled' && <div className="muted-card">Quá trình tạo bài thuyết trình đã dừng.</div>}

              {selectedProject.status === 'completed' && selectedProject.slides.length > 0 ? (
                <div className="slide-grid" aria-label="Bản xem trước các trang chiếu">
                  {selectedProject.slides.map((slide, index) => (
                    <article className="slide-card" key={`${slide.name}-${index}`}>
                      <div className="slide-image-wrap"><img src={svgDataUrl(slide.svg)} alt={`Bản xem trước trang ${index + 1}: ${slide.name}`} /></div>
                      <div className="slide-caption"><span>{String(index + 1).padStart(2, '0')}</span><span>{slide.name || `Trang ${index + 1}`}</span><span className="slide-arrow" aria-hidden="true"><ArrowRight size={14} /></span></div>
                    </article>
                  ))}
                </div>
              ) : selectedProject.status === 'completed' ? (
                <div className="empty-slides"><Presentation size={24} /><strong>Chưa có bản xem trước</strong><span>Backend đã hoàn tất nhưng chưa trả về trang chiếu nào.</span></div>
              ) : null}
            </section>
          ) : (
            <section className="authoring-view">
              <div className="welcome-block">
                <span className="eyebrow"><span className="eyebrow-line" /> TỪ Ý TƯỞNG ĐẾN TRANG CHIẾU</span>
                <h1>Một câu chuyện hay<br /><em>bắt đầu từ đây.</em></h1>
                <p>Thêm nội dung của bạn. PPT Master sẽ giúp bạn kể lại bằng những trang chiếu rõ ràng, có chủ đích.</p>
              </div>

              <form className="composer-card" onSubmit={beginGeneration}>
                <div className="composer-topline"><div className="composer-step"><span>01</span><span>THÔNG TIN BÀI THUYẾT TRÌNH</span></div><span className="private-label"><LockKeyhole size={12} /> Lưu cục bộ</span></div>

                <label className="field-label" htmlFor="deck-title">Tên bài thuyết trình</label>
                <input id="deck-title" className="title-input" type="text" maxLength={120} placeholder="Ví dụ: Chiến lược thương hiệu 2025" value={title} onChange={(event) => setTitle(event.target.value)} />

                <div className="field-row"><label className="field-label" htmlFor="deck-source">Nội dung chính</label><span className="field-hint">Dán ghi chú, dàn ý hoặc ý tưởng</span></div>
                <div className="source-wrap">
                  <textarea id="deck-source" value={source} onChange={(event) => setSource(event.target.value)} onKeyDown={onComposerKeyDown} placeholder={'Chia sẻ điều bạn muốn trình bày…\n\nBạn có thể bắt đầu bằng một ý tưởng sơ lược. Thêm bối cảnh, thông tin quan trọng và điều bạn muốn người nghe ghi nhớ.'} rows={6} />
                  <div className="source-meta"><span>{words} từ <i /> {characters} ký tự</span><span>Ctrl ↵ để tạo</span></div>
                </div>

                <div className="field-row upload-heading"><span className="field-label">Tài liệu tham khảo <span className="optional">Không bắt buộc</span></span></div>
                <div className={`drop-zone ${isDragging ? 'dragging' : ''}`} onDragOver={(event) => { event.preventDefault(); setIsDragging(true) }} onDragLeave={() => setIsDragging(false)} onDrop={onDrop}>
                  <button className="upload-button" type="button" onClick={() => fileInput.current?.click()} aria-label="Chọn tệp để tải lên"><span className="upload-icon"><Upload size={17} /></span></button>
                  <div className="upload-copy"><strong>Kéo thả tài liệu vào đây</strong><span>hoặc <button className="text-button" type="button" onClick={() => fileInput.current?.click()}>chọn từ máy tính</button></span></div>
                  <span className="file-types">TXT · MD · DOCX</span>
                  <input ref={fileInput} type="file" accept=".txt,.md,.docx" multiple hidden onChange={onFileChange} />
                </div>
                {files.length > 0 && <div className="file-list">{files.map((file) => <div className="file-chip" key={file.name}><FileText size={15} /><span className="file-name">{file.name}</span><span className="file-type-tag">{fileLabel(file.name)}</span><button type="button" aria-label={`Xóa ${file.name}`} onClick={() => setFiles((current) => current.filter((entry) => entry.name !== file.name))}><X size={14} /></button></div>)}</div>}

                <div className="form-divider" />
                <div className="field-row count-heading"><span className="field-label">Số lượng trang chiếu</span><span className="field-hint">1–6 trang</span></div>
                <div className="count-picker" role="group" aria-label="Số lượng trang chiếu">
                  {[1, 2, 3, 4, 5, 6].map((count) => <button key={count} type="button" className={slideCount === count ? 'active' : ''} aria-pressed={slideCount === count} onClick={() => setSlideCount(count)}>{count}</button>)}
                </div>

                <div className="field-row style-heading"><span className="field-label">Chọn phong cách</span><button className="subtle-help" type="button" title="Có thể thay đổi phong cách ở lần tạo tiếp theo"><CircleHelp size={14} /></button></div>
                <div className="style-grid">
                  {styleOptions.map((option) => <button key={option.id} className={`style-card style-${option.id} ${style === option.id ? 'chosen' : ''}`} type="button" aria-pressed={style === option.id} onClick={() => setStyle(option.id)}><span className="style-art"><span>{option.mark}</span><i /><i /><i /></span><span className="style-card-copy"><strong>{option.name}</strong><small>{option.detail}</small></span>{style === option.id && <span className="style-check"><Check size={12} /></span>}</button>)}
                </div>

                {workspaceError && <div className="inline-error" role="alert"><AlertCircle size={15} />{workspaceError}</div>}
                {backendError && <div className="inline-backend"><span className="connection-dot" /><span>Chưa kết nối backend. Hãy kiểm tra dịch vụ cục bộ rồi thử lại.</span><button type="button" onClick={() => void refreshProjects(true)}>Thử lại</button></div>}

                {isGenerating && !selectedProject && <div className="progress-card start-progress"><div className="progress-topline"><span><LoaderCircle size={16} className="spin" /> Đang khởi tạo bài thuyết trình</span><strong>…</strong></div><div className="progress-track"><span className="progress-indeterminate" /></div><div className="progress-foot"><span>Đang kết nối backend và gửi yêu cầu.</span><button type="button" onClick={() => void stopGeneration(selectedId ?? undefined)} disabled={isCancelling}>{isCancelling ? 'Đang dừng…' : 'Hủy tạo'}</button></div></div>}

                <div className="composer-footer"><span><LockKeyhole size={13} /> Nội dung chỉ được gửi sau khi bạn xác nhận. Dự án và slide lưu cục bộ, không mã hóa.</span><button className="generate-button" type="submit" disabled={isGenerating}>{isGenerating ? <LoaderCircle size={16} className="spin" /> : <Sparkles size={16} />}<span>{isGenerating ? 'Đang tạo…' : 'Tạo bài thuyết trình'}</span><ArrowRight size={15} /></button></div>
              </form>
              <div className="below-composer"><span><Clock3 size={14} /> Tạo trong vài phút</span><i /><span><FolderOpen size={14} /> PPTX có thể chỉnh sửa</span><i /><span>Được hỗ trợ bởi AI</span></div>
              {projects.length === 0 && !loadingProjects && !backendError && <div className="illustrative-note"><span className="illustrative-art"><span /><span /><span /></span><span><strong>Một trang trống, mọi khả năng.</strong><small>Chưa có dự án nào — bắt đầu bài đầu tiên của bạn ở trên.</small></span></div>}
            </section>
          )}
        </div>
      </main>

      {notice && <div className="toast" role="status"><Check size={16} />{notice}</div>}

      {settingsOpen && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setSettingsOpen(false) }}>
          <section className="modal settings-modal" role="dialog" aria-modal="true" aria-labelledby="settings-title">
            <div className="modal-head"><span className="modal-symbol"><Settings2 size={19} /></span><button className="icon-button" type="button" onClick={() => setSettingsOpen(false)} aria-label="Đóng"><X size={18} /></button></div>
            <h2 id="settings-title">Kết nối mô hình AI</h2>
            <p className="modal-description">Nhập cấu hình API của bạn. Khóa API chỉ được giữ trong bộ nhớ của ứng dụng trong phiên này.</p>
            <form onSubmit={submitSettings}>
              <label className="field-label" htmlFor="api-url">Địa chỉ API cơ sở</label>
              <input id="api-url" className="modal-input" type="url" value={settings.base_url} onChange={(event) => setSettings((current) => ({ ...current, base_url: event.target.value }))} placeholder="https://api.openai.com/v1" required />
              <label className="field-label modal-label" htmlFor="api-model">Tên model</label>
              <input id="api-model" className="modal-input" type="text" value={settings.model} onChange={(event) => setSettings((current) => ({ ...current, model: event.target.value }))} placeholder="gpt-4o" required />
              <label className="field-label modal-label" htmlFor="api-key">API key</label>
              <div className="key-input-wrap"><input id="api-key" className="modal-input" type={showKey ? 'text' : 'password'} autoComplete="off" spellCheck={false} value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder="Dán khóa API của bạn" /><button type="button" onClick={() => setShowKey((visible) => !visible)}>{showKey ? 'Ẩn' : 'Hiện'}</button></div>
              <div className="key-note"><LockKeyhole size={13} /> Khóa không được lưu vào ổ đĩa hoặc trình duyệt.</div>
              <div className="modal-actions"><button className="secondary-button" type="button" onClick={() => setSettingsOpen(false)}>Để sau</button><button className="export-button" type="submit"><Check size={15} /> Lưu cấu hình</button></div>
            </form>
          </section>
        </div>
      )}

      {consentOpen && (
        <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setConsentOpen(false) }}>
          <section className="modal consent-modal" role="dialog" aria-modal="true" aria-labelledby="consent-title">
            <div className="modal-head"><span className="modal-symbol consent-symbol"><Sparkles size={19} /></span><button className="icon-button" type="button" onClick={() => setConsentOpen(false)} aria-label="Đóng"><X size={18} /></button></div>
            <span className="eyebrow consent-eyebrow">TRƯỚC KHI BẮT ĐẦU</span>
            <h2 id="consent-title">Một lưu ý về dữ liệu và chi phí</h2>
            <p className="modal-description">Để tạo bài thuyết trình, nội dung và tài liệu bạn đã cung cấp sẽ được gửi qua kết nối internet đến dịch vụ API tại <strong>{settings.base_url}</strong>, sử dụng model <strong>{settings.model}</strong>.</p>
            <div className="disclosure-points"><div><span><Upload size={15} /></span><p><strong>Dữ liệu được gửi ra ngoài</strong><small>Nhà cung cấp API có thể xử lý nội dung theo chính sách riêng của họ.</small></p></div><div><span><KeyRound size={15} /></span><p><strong>Chi phí do nhà cung cấp tính</strong><small>PPT Master không thu phí API; nhà cung cấp của bạn có thể tính phí theo mức sử dụng.</small></p></div></div>
            <label className="consent-check"><input type="checkbox" checked={consentChecked} onChange={(event) => setConsentChecked(event.target.checked)} /><span>Tôi hiểu nội dung sẽ được gửi đến nhà cung cấp API và có thể phát sinh chi phí.</span></label>
            <div className="modal-actions"><button className="secondary-button" type="button" onClick={() => setConsentOpen(false)}>Quay lại</button><button className="generate-button" type="button" disabled={!consentChecked} onClick={() => void runGeneration()}><Sparkles size={15} /> Bắt đầu tạo <ArrowRight size={14} /></button></div>
          </section>
        </div>
      )}
    </div>
  )
}
