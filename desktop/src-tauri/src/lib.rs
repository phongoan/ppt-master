use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::Value;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

const MAX_REQUEST_BYTES: usize = 25 * 1024 * 1024;
const MAX_RESPONSE_BYTES: usize = 96 * 1024 * 1024;
const MAX_STDERR_BYTES: usize = 2 * 1024 * 1024;
const MAX_PRESENTATION_BYTES: usize = 64 * 1024 * 1024;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(600);

#[tauri::command]
async fn backend_request(app: AppHandle, request: String) -> Result<String, String> {
    if request.len() > MAX_REQUEST_BYTES {
        return Err("Yêu cầu vượt quá giới hạn 25 MB.".into());
    }

    let resource_dir = app
        .path()
        .resource_dir()
        .map_err(|error| format!("Không tìm thấy thư mục tài nguyên: {error}"))?;
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("Không tìm thấy thư mục dữ liệu ứng dụng: {error}"))?;

    tauri::async_runtime::spawn_blocking(move || {
        run_backend(&resource_dir, &app_data_dir, request)
    })
    .await
    .map_err(|error| format!("Không thể chạy tác vụ backend: {error}"))?
}

#[tauri::command]
async fn save_presentation(name: String, content_base64: String) -> Result<bool, String> {
    if content_base64.len() > (MAX_PRESENTATION_BYTES * 4 / 3) + 8 {
        return Err("Tệp trình chiếu vượt quá giới hạn 64 MB.".into());
    }
    let bytes = STANDARD
        .decode(content_base64)
        .map_err(|_| "Dữ liệu trình chiếu không hợp lệ.".to_string())?;
    if bytes.len() > MAX_PRESENTATION_BYTES {
        return Err("Tệp trình chiếu vượt quá giới hạn 64 MB.".into());
    }

    tauri::async_runtime::spawn_blocking(move || save_presentation_file(&name, &bytes))
        .await
        .map_err(|error| format!("Không thể mở hộp thoại lưu: {error}"))?
}

fn save_presentation_file(name: &str, bytes: &[u8]) -> Result<bool, String> {
    let suggested_name = safe_presentation_name(name);
    let Some(mut path) = rfd::FileDialog::new()
        .add_filter("PowerPoint presentation", &["pptx"])
        .set_file_name(&suggested_name)
        .save_file()
    else {
        return Ok(false);
    };

    path.set_extension("pptx");
    fs::write(&path, bytes).map_err(|error| format!("Không thể lưu tệp trình chiếu: {error}"))?;
    Ok(true)
}

fn safe_presentation_name(name: &str) -> String {
    let leaf = Path::new(name)
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("presentation.pptx");
    let stem = Path::new(leaf)
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or_default();
    let cleaned: String = stem
        .chars()
        .filter(|character| character.is_ascii_alphanumeric() || " -_()".contains(*character))
        .take(96)
        .collect();
    let cleaned = cleaned.trim().trim_matches('.');
    if cleaned.is_empty() {
        "presentation.pptx".into()
    } else {
        format!("{cleaned}.pptx")
    }
}

fn run_backend(
    resource_dir: &Path,
    app_data_dir: &Path,
    request: String,
) -> Result<String, String> {
    let backend_dir = resource_dir.join("backend");
    let executable = backend_dir.join("ppt-master-backend.exe");
    if !executable.is_file() {
        return Err(
            "Không tìm thấy backend đã đóng gói. Hãy chạy scripts/build-windows.ps1 trước.".into(),
        );
    }

    fs::create_dir_all(app_data_dir)
        .map_err(|error| format!("Không thể tạo thư mục dữ liệu ứng dụng: {error}"))?;
    let skill_dir = bundled_skill_dir(&backend_dir);

    #[cfg(not(windows))]
    {
        let _ = (executable, skill_dir, request);
        return Err("Backend desktop MVP hiện chỉ được hỗ trợ trên Windows.".into());
    }

    #[cfg(windows)]
    run_backend_process(&executable, &skill_dir, app_data_dir, request)
}

fn bundled_skill_dir(backend_dir: &Path) -> PathBuf {
    let onedir_path = backend_dir.join("_internal").join("skill");
    if onedir_path.is_dir() {
        onedir_path
    } else {
        backend_dir.join("skill")
    }
}

#[cfg(windows)]
fn run_backend_process(
    executable: &Path,
    skill_dir: &Path,
    app_data_dir: &Path,
    request: String,
) -> Result<String, String> {
    let mut command = Command::new(executable);
    command
        .arg("--request")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .env_clear()
        .env("PPT_MASTER_DESKTOP_DATA", app_data_dir)
        .env("PPT_MASTER_SKILL_DIR", skill_dir);

    for key in ["PATH", "SYSTEMROOT", "WINDIR", "TEMP", "TMP", "USERPROFILE"] {
        if let Some(value) = std::env::var_os(key) {
            command.env(key, value);
        }
    }

    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    command.creation_flags(CREATE_NO_WINDOW);

    let mut child = command
        .spawn()
        .map_err(|error| format!("Không thể khởi chạy backend: {error}"))?;
    let stdin = child
        .stdin
        .take()
        .ok_or_else(|| "Không mở được kênh gửi yêu cầu backend.".to_string())?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Không mở được kênh nhận kết quả backend.".to_string())?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| "Không mở được kênh lỗi backend.".to_string())?;

    let overflow = Arc::new(AtomicBool::new(false));
    let stdout_overflow = Arc::clone(&overflow);
    let stdout_reader = thread::spawn(move || read_bounded(stdout, MAX_RESPONSE_BYTES, stdout_overflow));
    let stderr_reader = thread::spawn(move || read_bounded(stderr, MAX_STDERR_BYTES, Arc::new(AtomicBool::new(false))));
    let writer = thread::spawn(move || {
        let mut stdin = stdin;
        stdin.write_all(request.as_bytes())?;
        stdin.flush()
    });

    let started = Instant::now();
    let status = loop {
        if overflow.load(Ordering::Relaxed) {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Backend tạo phản hồi vượt quá giới hạn cho phép.".into());
        }
        if started.elapsed() >= REQUEST_TIMEOUT {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Yêu cầu backend đã vượt quá thời gian chờ 10 phút.".into());
        }
        if let Some(status) = child
            .try_wait()
            .map_err(|error| format!("Không thể chờ backend hoàn tất: {error}"))?
        {
            break status;
        }
        thread::sleep(Duration::from_millis(100));
    };

    writer
        .join()
        .map_err(|_| "Không thể gửi yêu cầu đến backend.".to_string())?
        .map_err(|error| format!("Không thể gửi yêu cầu đến backend: {error}"))?;
    let stdout = stdout_reader
        .join()
        .map_err(|_| "Không thể đọc phản hồi backend.".to_string())?
        .map_err(|error| format!("Không thể đọc phản hồi backend: {error}"))?;
    let stderr = stderr_reader
        .join()
        .map_err(|_| "Không thể đọc thông báo backend.".to_string())?
        .map_err(|error| format!("Không thể đọc thông báo backend: {error}"))?;

    let response = String::from_utf8(stdout)
        .map_err(|_| "Backend trả về dữ liệu không phải UTF-8.".to_string())?;
    serde_json::from_str::<Value>(&response).map_err(|_| {
        let detail = String::from_utf8_lossy(&stderr);
        if detail.trim().is_empty() {
            "Backend trả về phản hồi JSON không hợp lệ.".to_string()
        } else {
            format!("Backend không thể xử lý yêu cầu: {}", detail.trim())
        }
    })?;

    if !status.success() && response.trim().is_empty() {
        return Err("Backend kết thúc với lỗi và không trả về kết quả.".into());
    }
    Ok(response)
}

#[cfg(windows)]
fn read_bounded<R: Read>(mut reader: R, limit: usize, overflow: Arc<AtomicBool>) -> std::io::Result<Vec<u8>> {
    let mut result = Vec::with_capacity(limit.min(64 * 1024));
    let mut chunk = [0_u8; 16 * 1024];
    loop {
        let count = reader.read(&mut chunk)?;
        if count == 0 {
            break;
        }
        let remaining = limit.saturating_sub(result.len());
        result.extend_from_slice(&chunk[..count.min(remaining)]);
        if count > remaining {
            overflow.store(true, Ordering::Relaxed);
        }
    }
    Ok(result)
}

pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![backend_request, save_presentation])
        .run(tauri::generate_context!())
        .expect("failed to run PPT Master Desktop");
}
