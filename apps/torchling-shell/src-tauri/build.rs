fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "capabilities", "window_action", "show_runtime_status", "open_pairing"
        ]),
    )).expect("Tauri build");
}
