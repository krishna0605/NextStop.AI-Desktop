use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureRect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
    pub width: i32,
    pub height: i32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureWindowNode {
    pub hwnd: String,
    pub title: String,
    pub class_name: String,
    pub visible: bool,
    pub style: i64,
    pub ex_style: i64,
    pub affinity: Option<u32>,
    pub rect: CaptureRect,
    pub children: Vec<CaptureWindowNode>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureProcessInfo {
    pub process_id: u32,
    pub parent_process_id: u32,
    pub command_line: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureDiagnosticsSummary {
    pub main_window_affinity: Option<u32>,
    pub d3d_child_detected: bool,
    pub gpu_process_present: bool,
    pub disable_gpu_flag_observed: bool,
    pub disable_direct_composition_flag_observed: bool,
    pub renderer_uses_gpu_memory_buffer: bool,
    pub likely_root_cause: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureDiagnosticsReport {
    pub platform: String,
    pub app_pid: u32,
    pub app_executable: String,
    pub requested_browser_args: Option<String>,
    pub main_window: Option<CaptureWindowNode>,
    pub app_windows: Vec<CaptureWindowNode>,
    pub webview_processes: Vec<CaptureProcessInfo>,
    pub summary: CaptureDiagnosticsSummary,
    pub observations: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct RawCaptureProcessInfo {
    #[serde(rename = "ProcessId")]
    process_id: u32,
    #[serde(rename = "ParentProcessId")]
    parent_process_id: u32,
    #[serde(rename = "CommandLine")]
    command_line: Option<String>,
}

const SOFTWARE_RENDER_ARGS: &str = "";



#[cfg(target_os = "windows")]
mod platform {
    use super::*;
    use std::path::PathBuf;
    use std::process::Command;
    use windows::Win32::Foundation::{BOOL, HWND, LPARAM, RECT};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumChildWindows, EnumWindows, GetClassNameW, GetWindowDisplayAffinity, GetWindowLongPtrW,
        GetWindowRect, GetWindowTextW, GetWindowThreadProcessId, IsWindowVisible, GWL_EXSTYLE,
        GWL_STYLE,
    };

    #[derive(Default)]
    struct TopWindowContext {
        pid: u32,
        windows: Vec<CaptureWindowNode>,
    }

    #[derive(Default)]
    struct ChildWindowContext {
        windows: Vec<CaptureWindowNode>,
    }

    pub fn collect(app: &AppHandle) -> Result<CaptureDiagnosticsReport, String> {
        let main_window = app
            .get_webview_window("main")
            .ok_or("Main window not found")?;
        let main_hwnd = {
            let hwnd = main_window.hwnd().map_err(|error| error.to_string())?;
            HWND(hwnd.0)
        };
        let app_pid = std::process::id();
        let app_executable = current_executable_name();
        let requested_browser_args = app
            .config()
            .app
            .windows
            .iter()
            .find(|window| window.label == "main")
            .and_then(|window| window.additional_browser_args.clone());

        let app_windows = collect_windows_for_pid(app_pid);
        let main_window_report = Some(inspect_window(main_hwnd, true));
        let webview_processes = collect_webview_processes(&app_executable)?;
        let summary = build_summary(
            main_window_report.as_ref(),
            &app_windows,
            &webview_processes,
        );
        let observations = build_observations(
            main_window_report.as_ref(),
            &webview_processes,
            &summary,
            requested_browser_args.as_deref(),
        );

        Ok(CaptureDiagnosticsReport {
            platform: "windows".to_string(),
            app_pid,
            app_executable,
            requested_browser_args,
            main_window: main_window_report,
            app_windows,
            webview_processes,
            summary,
            observations,
        })
    }

    pub fn open_lab_window(app: &AppHandle) -> Result<(), String> {
        if let Some(window) = app.get_webview_window("capture-lab") {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
            return Ok(());
        }

        let data_directory = capture_lab_data_dir(app)?;
        std::fs::create_dir_all(&data_directory)
            .map_err(|error| format!("Failed to create capture lab profile: {error}"))?;

        let window = WebviewWindowBuilder::new(
            app,
            "capture-lab",
            WebviewUrl::App("index.html#capture-lab".into()),
        )
        .title("Capture Lab")
        .inner_size(960.0, 720.0)
        .min_inner_size(720.0, 520.0)
        .resizable(true)
        .focused(true)
        .content_protected(false)
        .data_directory(data_directory)
        .build()
        .map_err(|error| error.to_string())?;

        let _ = window.set_content_protected(false);
        Ok(())
    }

    fn capture_lab_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
        app.path()
            .app_data_dir()
            .map_err(|error| error.to_string())
            .map(|path| path.join("capture-lab-webview"))
    }

    fn current_executable_name() -> String {
        std::env::current_exe()
            .ok()
            .and_then(|path| {
                path.file_name()
                    .map(|name| name.to_string_lossy().to_string())
            })
            .unwrap_or_else(|| "nextstop-ai.exe".to_string())
    }

    fn collect_webview_processes(executable_name: &str) -> Result<Vec<CaptureProcessInfo>, String> {
        let escaped_name = executable_name.replace('\'', "''");
        let script = format!(
            "$items = Get-CimInstance Win32_Process | Where-Object {{ $_.Name -eq 'msedgewebview2.exe' -and $_.CommandLine -like '*--webview-exe-name={escaped_name}*' }} | Select-Object ProcessId, ParentProcessId, CommandLine; if ($items) {{ $items | ConvertTo-Json -Depth 4 -Compress }} else {{ '[]' }}"
        );

        let output = Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", &script])
            .output()
            .map_err(|error| format!("Failed to query WebView2 process list: {error}"))?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            return Err(if stderr.is_empty() {
                "PowerShell did not return WebView2 process diagnostics.".to_string()
            } else {
                stderr
            });
        }

        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if stdout.is_empty() || stdout == "null" {
            return Ok(Vec::new());
        }

        if let Ok(processes) = serde_json::from_str::<Vec<RawCaptureProcessInfo>>(&stdout) {
            return Ok(processes
                .into_iter()
                .map(|process| CaptureProcessInfo {
                    process_id: process.process_id,
                    parent_process_id: process.parent_process_id,
                    command_line: process.command_line,
                })
                .collect());
        }

        if let Ok(process) = serde_json::from_str::<RawCaptureProcessInfo>(&stdout) {
            return Ok(vec![CaptureProcessInfo {
                process_id: process.process_id,
                parent_process_id: process.parent_process_id,
                command_line: process.command_line,
            }]);
        }

        Err("Failed to parse WebView2 diagnostics output.".to_string())
    }

    fn build_summary(
        main_window: Option<&CaptureWindowNode>,
        app_windows: &[CaptureWindowNode],
        webview_processes: &[CaptureProcessInfo],
    ) -> CaptureDiagnosticsSummary {
        let command_lines: Vec<&str> = webview_processes
            .iter()
            .filter_map(|process| process.command_line.as_deref())
            .collect();

        let d3d_child_detected = app_windows.iter().any(has_d3d_child_window);
        let gpu_process_present = command_lines
            .iter()
            .any(|command_line| command_line.contains("--type=gpu-process"));
        let disable_gpu_flag_observed = command_lines
            .iter()
            .any(|command_line| command_line.contains("--disable-gpu"));
        let disable_direct_composition_flag_observed = command_lines
            .iter()
            .any(|command_line| command_line.contains("--disable-direct-composition"));
        let renderer_uses_gpu_memory_buffer = command_lines
            .iter()
            .any(|command_line| command_line.contains("--video-capture-use-gpu-memory-buffer"));
        let main_window_affinity = main_window.and_then(|window| window.affinity);

        let likely_root_cause = if d3d_child_detected && renderer_uses_gpu_memory_buffer {
            "WebView2 is still presenting through a D3D-backed compositor path, which can break standard Print Screen capture even when display affinity is disabled.".to_string()
        } else if gpu_process_present && disable_gpu_flag_observed {
            "WebView2 is still creating a GPU helper process even with software-rendering flags, so Chromium composition is still the most likely capture failure point.".to_string()
        } else if main_window_affinity.unwrap_or(0) != 0 {
            "The main app window is still reporting capture protection through display affinity."
                .to_string()
        } else {
            "The window is not capture-protected, so the remaining likely cause is WebView2 runtime composition or Windows capture behavior around Chromium-backed surfaces.".to_string()
        };

        CaptureDiagnosticsSummary {
            main_window_affinity,
            d3d_child_detected,
            gpu_process_present,
            disable_gpu_flag_observed,
            disable_direct_composition_flag_observed,
            renderer_uses_gpu_memory_buffer,
            likely_root_cause,
        }
    }

    fn build_observations(
        main_window: Option<&CaptureWindowNode>,
        webview_processes: &[CaptureProcessInfo],
        summary: &CaptureDiagnosticsSummary,
        requested_browser_args: Option<&str>,
    ) -> Vec<String> {
        let mut observations = Vec::new();

        if let Some(window) = main_window {
            observations.push(format!(
                "Main window class is {} and display affinity is {}.",
                window.class_name,
                window.affinity.unwrap_or(0)
            ));
        }

        if let Some(args) = requested_browser_args {
            observations.push(format!("Configured WebView2 browser args: {args}."));
        }

        if summary.d3d_child_detected {
            observations.push(
                "The app window tree still includes an Intermediate D3D Window child surface."
                    .to_string(),
            );
        } else {
            observations.push("No Intermediate D3D child surface was detected.".to_string());
        }

        if summary.gpu_process_present {
            observations.push(
                "A WebView2 GPU helper process is still present for this app instance.".to_string(),
            );
        }

        if summary.renderer_uses_gpu_memory_buffer {
            observations.push(
                "The WebView2 renderer still advertises --video-capture-use-gpu-memory-buffer."
                    .to_string(),
            );
        }

        if webview_processes.is_empty() {
            observations.push(
                "No WebView2 subprocesses were captured for this app, so process-level diagnostics are incomplete."
                    .to_string(),
            );
        }

        observations.push(summary.likely_root_cause.clone());
        observations
    }

    fn has_d3d_child_window(window: &CaptureWindowNode) -> bool {
        if window.class_name == "Intermediate D3D Window" {
            return true;
        }

        window.children.iter().any(has_d3d_child_window)
    }

    fn collect_windows_for_pid(pid: u32) -> Vec<CaptureWindowNode> {
        let mut context = TopWindowContext {
            pid,
            windows: Vec::new(),
        };

        unsafe {
            let context_ptr = &mut context as *mut TopWindowContext;
            let _ = EnumWindows(Some(enum_top_windows_proc), LPARAM(context_ptr as isize));
        }

        context.windows
    }

    unsafe extern "system" fn enum_top_windows_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let context = &mut *(lparam.0 as *mut TopWindowContext);
        let mut process_id = 0u32;
        let _ = GetWindowThreadProcessId(hwnd, Some(&mut process_id));

        if process_id == context.pid {
            context.windows.push(inspect_window(hwnd, true));
        }

        BOOL(1)
    }

    unsafe extern "system" fn enum_child_windows_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let context = &mut *(lparam.0 as *mut ChildWindowContext);
        context.windows.push(inspect_window(hwnd, false));
        BOOL(1)
    }

    fn inspect_window(hwnd: HWND, include_children: bool) -> CaptureWindowNode {
        let children = if include_children {
            collect_child_windows(hwnd)
        } else {
            Vec::new()
        };

        let rect = get_window_rect(hwnd);
        let mut affinity = 0u32;
        let affinity_result = unsafe { GetWindowDisplayAffinity(hwnd, &mut affinity) };

        CaptureWindowNode {
            hwnd: format!("{:#x}", hwnd.0 as usize),
            title: get_window_title(hwnd),
            class_name: get_window_class_name(hwnd),
            visible: unsafe { IsWindowVisible(hwnd).as_bool() },
            style: unsafe { GetWindowLongPtrW(hwnd, GWL_STYLE) as i64 },
            ex_style: unsafe { GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as i64 },
            affinity: if affinity_result.is_ok() {
                Some(affinity)
            } else {
                None
            },
            rect,
            children,
        }
    }

    fn collect_child_windows(hwnd: HWND) -> Vec<CaptureWindowNode> {
        let mut context = ChildWindowContext::default();
        unsafe {
            let context_ptr = &mut context as *mut ChildWindowContext;
            let _ = EnumChildWindows(
                hwnd,
                Some(enum_child_windows_proc),
                LPARAM(context_ptr as isize),
            );
        }
        context.windows
    }

    fn get_window_title(hwnd: HWND) -> String {
        let mut buffer = [0u16; 512];
        let length = unsafe { GetWindowTextW(hwnd, &mut buffer) } as usize;
        String::from_utf16_lossy(&buffer[..length])
    }

    fn get_window_class_name(hwnd: HWND) -> String {
        let mut buffer = [0u16; 256];
        let length = unsafe { GetClassNameW(hwnd, &mut buffer) } as usize;
        String::from_utf16_lossy(&buffer[..length])
    }

    fn get_window_rect(hwnd: HWND) -> CaptureRect {
        let mut rect = RECT::default();
        let success = unsafe { GetWindowRect(hwnd, &mut rect) }.is_ok();

        if success {
            CaptureRect {
                left: rect.left,
                top: rect.top,
                right: rect.right,
                bottom: rect.bottom,
                width: rect.right - rect.left,
                height: rect.bottom - rect.top,
            }
        } else {
            CaptureRect {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
                width: 0,
                height: 0,
            }
        }
    }
}

#[cfg(not(target_os = "windows"))]
mod platform {
    use super::*;

    pub fn collect(_app: &AppHandle) -> Result<CaptureDiagnosticsReport, String> {
        Ok(CaptureDiagnosticsReport {
            platform: std::env::consts::OS.to_string(),
            app_pid: std::process::id(),
            app_executable: std::env::current_exe()
                .ok()
                .and_then(|path| {
                    path.file_name()
                        .map(|name| name.to_string_lossy().to_string())
                })
                .unwrap_or_else(|| "nextstop-ai".to_string()),
            requested_browser_args: None,
            main_window: None,
            app_windows: Vec::new(),
            webview_processes: Vec::new(),
            summary: CaptureDiagnosticsSummary {
                main_window_affinity: None,
                d3d_child_detected: false,
                gpu_process_present: false,
                disable_gpu_flag_observed: false,
                disable_direct_composition_flag_observed: false,
                renderer_uses_gpu_memory_buffer: false,
                likely_root_cause:
                    "Capture diagnostics are currently implemented only for Windows.".to_string(),
            },
            observations: vec![
                "Capture diagnostics are currently implemented only for Windows.".to_string(),
            ],
        })
    }

    pub fn open_lab_window(_app: &AppHandle) -> Result<(), String> {
        Err("Capture Lab is only implemented for Windows desktop builds.".to_string())
    }
}

pub fn collect(app: &AppHandle) -> Result<CaptureDiagnosticsReport, String> {
    platform::collect(app)
}

pub fn open_lab_window(app: &AppHandle) -> Result<(), String> {
    platform::open_lab_window(app)
}
