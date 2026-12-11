use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

fn fit(origin: i32, extent: u32, size: u32, requested: i32) -> i32 {
    requested.clamp(
        origin,
        origin.saturating_add(extent.saturating_sub(size) as i32),
    )
}

fn place(window: &WebviewWindow, reset: bool) -> tauri::Result<()> {
    let Some(monitor) = (if reset {
        None
    } else {
        window.current_monitor()?
    })
    .or(window.primary_monitor()?) else {
        return Ok(());
    };
    let area = monitor.work_area();
    let size = window.outer_size()?;
    let pos = window.outer_position()?;
    let x = if reset { area.position.x + 24 } else { pos.x };
    let y = if reset { area.position.y + 24 } else { pos.y };
    window.set_position(PhysicalPosition::new(
        fit(area.position.x, area.size.width, size.width, x),
        fit(area.position.y, area.size.height, size.height, y),
    ))
}

fn companion_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    app.get_webview_window("companion")
        .ok_or_else(|| "Open the companion first".into())
}

#[tauri::command]
pub async fn companion(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("companion") {
        window
            .unminimize()
            .and_then(|_| place(&window, false))
            .and_then(|_| window.set_focus())
            .map_err(|e| e.to_string())?;
        return Ok(());
    }
    let window = WebviewWindowBuilder::new(&app, "companion", WebviewUrl::App("index.html".into()))
        .title("Exile Atlas · Companion")
        .visible(false)
        .transparent(true)
        // WebView2 supplies every pixel. A redirected Win32 backing bitmap
        // otherwise leaves painted caption and resize borders behind the glass.
        .no_redirection_bitmap(true)
        .decorations(false)
        .shadow(false)
        .maximizable(false)
        .inner_size(420., 310.)
        .min_inner_size(380., 240.)
        .always_on_top(true)
        .build()
        .map_err(|e| e.to_string())?;
    #[cfg(windows)]
    round_companion(&window).map_err(|e| e.to_string())?;
    place(&window, false)
        .and_then(|_| window.show())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn companion_mode(app: AppHandle, expanded: bool) -> Result<(), String> {
    let window = companion_window(&app)?;
    let mut size = if expanded {
        LogicalSize::new(460., 700.)
    } else {
        LogicalSize::new(420., 310.)
    };
    if let Some(monitor) = window.current_monitor().map_err(|e| e.to_string())? {
        let height = monitor.work_area().size.height as f64 / monitor.scale_factor();
        size.height = f64::min(size.height, (height - 56.).max(240.));
    }
    window
        .set_size(size)
        .and_then(|_| place(&window, false))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn reset_placement(app: AppHandle) -> Result<(), String> {
    place(&companion_window(&app)?, true).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn show_main(app: AppHandle, destination: String) -> Result<(), String> {
    let main = app
        .get_webview_window("main")
        .ok_or("Reopen Exile Atlas to use the main workspace")?;
    main.unminimize()
        .and_then(|_| main.set_focus())
        .and_then(|_| main.emit_to("main", "navigate", destination))
        .map_err(|e| e.to_string())
}

// A CSS radius clips the web content, but not the Windows backdrop or hit area.
#[cfg(windows)]
fn round_companion(window: &WebviewWindow) -> tauri::Result<()> {
    use ::windows::Win32::{
        Foundation::HWND,
        Graphics::Gdi::{CreateRoundRectRgn, DeleteObject, SetWindowRgn},
        UI::HiDpi::GetDpiForWindow,
    };
    use tauri::{PhysicalSize, WindowEvent};

    let handle = window.hwnd()?.0 as isize;
    let clip = move |size: PhysicalSize<u32>| {
        if size.width == 0 || size.height == 0 {
            return; // Minimized.
        }
        // Only called for this live window. Windows takes ownership of a region
        // on success. The diameter matches the 36 CSS pixel companion radius.
        unsafe {
            let hwnd = HWND(handle as _);
            let diameter = (72 * GetDpiForWindow(hwnd) / 96) as i32;
            crate::backdrop::resize(size, diameter as f32 / 2.);
            let region = CreateRoundRectRgn(
                0,
                0,
                size.width as i32 + 1,
                size.height as i32 + 1,
                diameter,
                diameter,
            );
            if !region.is_invalid() && SetWindowRgn(hwnd, Some(region), true) == 0 {
                let _ = DeleteObject(region.into());
            }
        }
    };
    clip(window.inner_size()?);
    window.on_window_event(move |event| match event {
        WindowEvent::Resized(size) => clip(*size),
        WindowEvent::ScaleFactorChanged { new_inner_size, .. } => clip(*new_inner_size),
        WindowEvent::Destroyed => crate::backdrop::clear(),
        _ => {}
    });
    Ok(())
}

#[tauri::command]
pub fn frost(window: WebviewWindow, enabled: bool) -> Result<(), String> {
    if window.label() != "companion" {
        return Err("The desktop backdrop is only available in the companion".into());
    }
    #[cfg(windows)]
    {
        if !enabled {
            crate::backdrop::clear();
            return Ok(());
        }
        let hwnd = window.hwnd().map_err(|e| e.to_string())?;
        let size = window.inner_size().map_err(|e| e.to_string())?;
        let radius = window.scale_factor().map_err(|e| e.to_string())? as f32 * 36.;
        crate::backdrop::show(hwnd, size, radius)
            .map_err(|err| format!("Windows desktop blur is unavailable. Select Clear. {err}"))
    }
    #[cfg(not(windows))]
    if enabled {
        Err("Desktop blur requires Windows 11.".into())
    } else {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::fit;
    #[test]
    fn disconnected_display_and_negative_origins() {
        assert_eq!(fit(0, 1920, 460, 2900), 1460);
        assert_eq!(fit(-1920, 1920, 420, -2000), -1920);
        assert_eq!(fit(0, 580, 700, 400), 0);
    }
}
