//! Windows' window-wide acrylic draws square corners even with a window region.
//! Use a clipped backdrop visual beneath WebView2 instead, only in frosted mode.
use std::{
    cell::{OnceCell, RefCell},
    mem::size_of_val,
};
use tauri::PhysicalSize;
use windows::{
    core::{Interface, Result},
    System::{DispatcherQueue, DispatcherQueueController},
    Win32::{
        Foundation::HWND,
        Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_USE_HOSTBACKDROPBRUSH},
        System::WinRT::{
            Composition::ICompositorDesktopInterop, CreateDispatcherQueueController,
            DispatcherQueueOptions, DQTAT_COM_STA, DQTYPE_THREAD_CURRENT,
        },
    },
    UI::Composition::{
        CompositionRoundedRectangleGeometry, Compositor, Desktop::DesktopWindowTarget, SpriteVisual,
    },
};
use windows_numerics::Vector2;

// Tauri dispatches synchronous window commands and window events on the UI thread.
// There is just one companion; its target must be released before another opens.
thread_local! {
    static DISPATCHER: OnceCell<DispatcherQueueController> = const { OnceCell::new() };
    static BACKDROP: RefCell<Option<Backdrop>> = const { RefCell::new(None) };
}

struct Backdrop {
    target: DesktopWindowTarget,
    visual: SpriteVisual,
    shape: CompositionRoundedRectangleGeometry,
}

impl Backdrop {
    fn create(hwnd: HWND) -> Result<Self> {
        let enabled = 1i32;
        // Only the companion's own live HWND; Windows 11 grants this window
        // access to the composited backdrop, not a readable capture of it.
        unsafe {
            DwmSetWindowAttribute(
                hwnd,
                DWMWA_USE_HOSTBACKDROPBRUSH,
                std::ptr::from_ref(&enabled).cast(),
                size_of_val(&enabled) as u32,
            )?;
        }
        if DispatcherQueue::GetForCurrentThread().is_err() {
            let options = DispatcherQueueOptions {
                dwSize: size_of::<DispatcherQueueOptions>() as u32,
                threadType: DQTYPE_THREAD_CURRENT,
                apartmentType: DQTAT_COM_STA,
            };
            let queue = unsafe { CreateDispatcherQueueController(options)? };
            DISPATCHER.with(|controller| controller.set(queue).ok());
        }
        let compositor = Compositor::new()?;
        let interop: ICompositorDesktopInterop = compositor.cast()?;
        let target = unsafe { interop.CreateDesktopWindowTarget(hwnd, false)? };
        let visual = compositor.CreateSpriteVisual()?;
        let shape = compositor.CreateRoundedRectangleGeometry()?;
        visual.SetClip(&compositor.CreateGeometricClipWithGeometry(&shape)?)?;
        visual.SetBrush(&compositor.CreateHostBackdropBrush()?)?;
        target.SetRoot(&visual)?;
        Ok(Self {
            target,
            visual,
            shape,
        })
    }

    fn resize(&self, size: PhysicalSize<u32>, radius: f32) -> Result<()> {
        let extent = Vector2 {
            X: size.width as f32,
            Y: size.height as f32,
        };
        self.shape.SetSize(extent)?;
        self.shape.SetCornerRadius(Vector2 {
            X: radius,
            Y: radius,
        })?;
        self.visual.SetSize(extent)
    }
}

pub fn show(hwnd: HWND, size: PhysicalSize<u32>, radius: f32) -> Result<()> {
    BACKDROP.with_borrow_mut(|slot| {
        let backdrop = match slot {
            Some(current) => current,
            None => slot.insert(Backdrop::create(hwnd)?),
        };
        backdrop.resize(size, radius)
    })
}

pub fn resize(size: PhysicalSize<u32>, radius: f32) {
    BACKDROP.with_borrow(|slot| {
        if let Some(backdrop) = slot {
            let _ = backdrop.resize(size, radius);
        }
    });
}

pub fn clear() {
    if let Some(backdrop) = BACKDROP.take() {
        let _ = backdrop.target.Close();
    }
}
