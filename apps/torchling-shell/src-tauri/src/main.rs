#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use std::{io::{BufRead, BufReader}, os::windows::process::CommandExt, process::{Command, Stdio}, sync::Mutex};
use tauri::{Manager, Webview, State, WebviewWindow, WindowEvent};

#[derive(Default)]
struct Runtime(Mutex<Option<&'static str>>);

fn trusted(w: &WebviewWindow) -> Result<(), ()> {
    let u = w.url().map_err(|_| ())?;
    if w.label() != "main" || u.scheme() != "http" || u.host_str() != Some("tauri.localhost")
        || u.port().is_some() || !u.username().is_empty() || u.password().is_some() {
        return Err(());
    }
    Ok(())
}

#[tauri::command]
fn capabilities(window: WebviewWindow, caller: Webview, state: State<Runtime>) -> Result<Vec<&'static str>, ()> {
    if caller.label() != "main" { return Err(()); }
    trusted(&window)?;
    let mut caps = vec!["window", state.0.lock().map_err(|_| ())?.unwrap_or("unknown")];
    if window.is_maximized().map_err(|_| ())? { caps.push("maximized"); }
    Ok(caps)
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "lowercase")]
enum Action { Minimize, Maximize, Restore, Drag, Close }

#[tauri::command]
fn window_action(window: WebviewWindow, caller: Webview, action: Action) -> Result<bool, ()> {
    if caller.label() != "main" { return Err(()); }
    trusted(&window)?;
    match action {
        Action::Minimize => window.minimize(),
        Action::Maximize => window.maximize(),
        Action::Restore => window.unmaximize(),
        Action::Drag => window.start_dragging(),
        Action::Close => window.hide(),
    }.map_err(|_| ())?;
    Ok(true)
}

#[tauri::command]
fn show_runtime_status(window: WebviewWindow, caller: Webview) -> Result<bool, ()> {
    if caller.label() != "main" { return Err(()); }
    trusted(&window)?;
    window.eval("document.dispatchEvent(new Event('torchling-status'))").map_err(|_| ())?;
    Ok(true)
}

#[tauri::command]
fn open_pairing(window: WebviewWindow, caller: Webview) -> Result<bool, ()> {
    if caller.label() != "main" { return Err(()); }
    trusted(&window)?;
    window.eval("document.dispatchEvent(new Event('torchling-pair'))").map_err(|_| ())?;
    Ok(true)
}

fn launch(app: tauri::AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let root = app.path().resource_dir()?.join("runtime").canonicalize()?;
    let local = app.path().app_local_data_dir()?;
    std::fs::create_dir_all(&local)?;
    let mut child = Command::new(root.join("node.exe"))
        .arg(root.join("main.mjs")).current_dir(local).env_clear()
        .env("SystemRoot", std::env::var_os("SystemRoot").ok_or("SystemRoot")?)
        .creation_flags(0x08000000).stdin(Stdio::null()).stdout(Stdio::piped())
        .stderr(Stdio::null()).spawn()?;
    let stdout = child.stdout.take().ok_or("runtime pipe")?;
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            let next = match line.as_str() {
                "active" => "active",
                "idle" => "idle",
                "unpaired" => {
                    if let Some(w) = app.get_webview_window("main") { if trusted(&w).is_ok() { let _ = w.eval("document.dispatchEvent(new Event('torchling-pair'))"); } }
                    "unknown"
                }
                _ => "unknown",
            };
            let state = app.state::<Runtime>();
            if let Ok(mut s) = state.0.lock() { *s = Some(next); };
        }
        let _ = child.wait();
        let state = app.state::<Runtime>();
        if let Ok(mut s) = state.0.lock() { *s = None; };
    });
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Runtime::default())
        .invoke_handler(tauri::generate_handler![capabilities,window_action,show_runtime_status,open_pairing])
        .setup(|app| {
            if launch(app.handle().clone()).is_err() {
                if let Some(w) = app.get_webview_window("main") { if trusted(&w).is_ok() { let _ = w.eval("document.dispatchEvent(new Event('torchling-status'))"); } }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                if let Some(w) = window.get_webview_window("main") {
                    if trusted(&w).is_ok() {
                        let _ = w.eval("document.dispatchEvent(new Event('torchling-close-request'))");
                    }
                }
            }
        })
        .run(tauri::generate_context!()).expect("desktop initialization failed");
}
