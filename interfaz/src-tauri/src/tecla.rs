//! Tecla para hablar desde cualquier programa: Control derecha, mientras se mantiene pulsada.
//!
//! Solo observa: la tecla llega igual al programa que se esté usando. De las demás teclas no se mira cuál es ni se guarda
//! nada; únicamente que, con Control derecha pulsada, otra cualquiera indica una combinación, como Control+C, y no un dictado.
//!
//! AltGr no estorba: en el teclado español Windows la acompaña de un Control *izquierda* simulado, que es otra tecla.

use std::{
    env,
    ptr::null_mut,
    sync::{
        OnceLock,
        atomic::{AtomicBool, AtomicU32, Ordering::Relaxed},
        mpsc::{RecvTimeoutError, Sender, channel},
    },
    thread,
    time::Duration,
};

use windows_sys::Win32::{
    Foundation::{LPARAM, LRESULT, WPARAM},
    System::LibraryLoader::GetModuleHandleW,
    UI::{
        Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_LCONTROL, VK_LWIN, VK_MBUTTON, VK_MENU, VK_RBUTTON, VK_RCONTROL, VK_RWIN, VK_SHIFT},
        WindowsAndMessaging::{CallNextHookEx, GetMessageW, KBDLLHOOKSTRUCT, SetWindowsHookExW, WH_KEYBOARD_LL, WM_KEYDOWN, WM_SYSKEYDOWN},
    },
};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Aviso {
    Pulsada,
    Soltada,
    /// Era una combinación de teclas: no hay que enviar nada.
    Combinada,
}

static TECLA: AtomicU32 = AtomicU32::new(VK_RCONTROL as u32);
static PULSADA: AtomicBool = AtomicBool::new(false); // mientras dure, para no contar las repeticiones
static DICTANDO: AtomicBool = AtomicBool::new(false); // pulsada y sin combinar
static AVISOS: OnceLock<Sender<Aviso>> = OnceLock::new();

fn avisar(aviso: Aviso) {
    if let Some(avisos) = AVISOS.get() {
        let _ = avisos.send(aviso);
    }
}
fn baja(tecla: u16) -> bool {
    // SAFETY: consulta sin efectos.
    unsafe { GetAsyncKeyState(i32::from(tecla)) < 0 }
}
fn terminar(aviso: Aviso) {
    if DICTANDO.swap(false, Relaxed) {
        avisar(aviso);
    }
}

/// Windows espera a que esto termine antes de entregar cada tecla: solo anota y avisa.
unsafe extern "system" fn observar(codigo: i32, mensaje: WPARAM, datos: LPARAM) -> LRESULT {
    if codigo >= 0 {
        // SAFETY: con código no negativo, `datos` apunta a esta estructura.
        let tecla = unsafe { (*(datos as *const KBDLLHOOKSTRUCT)).vkCode };
        let pulsa = matches!(mensaje as u32, WM_KEYDOWN | WM_SYSKEYDOWN);
        if tecla != TECLA.load(Relaxed) {
            if pulsa {
                terminar(Aviso::Combinada);
            }
        } else if !pulsa {
            PULSADA.store(false, Relaxed);
            terminar(Aviso::Soltada);
        } else if !PULSADA.swap(true, Relaxed) && ![VK_SHIFT, VK_LCONTROL, VK_MENU, VK_LWIN, VK_RWIN].into_iter().any(baja) {
            DICTANDO.store(true, Relaxed);
            avisar(Aviso::Pulsada);
        }
    }
    // SAFETY: se entrega a los demás tal como ha llegado.
    unsafe { CallNextHookEx(null_mut(), codigo, mensaje, datos) }
}

/// Llama a `atender` con cada cambio, en un hilo propio. `JARVIS_TECLA` admite otro código de tecla de Windows, o 0 para ninguna.
pub fn vigilar(atender: impl Fn(Aviso) + Send + 'static) {
    if let Some(otra) = env::var("JARVIS_TECLA").ok().and_then(|t| t.parse().ok()) {
        if otra == 0 {
            return;
        }
        TECLA.store(otra, Relaxed);
    }
    let (avisos, recibidos) = channel();
    if AVISOS.set(avisos).is_err() {
        return;
    }
    thread::spawn(|| {
        // SAFETY: el observador vive tanto como el programa y este hilo atiende sus mensajes.
        unsafe {
            SetWindowsHookExW(WH_KEYBOARD_LL, Some(observar), GetModuleHandleW(std::ptr::null()), 0);
            let mut mensaje = std::mem::zeroed();
            while GetMessageW(&mut mensaje, null_mut(), 0, 0) > 0 {}
        }
    });
    thread::spawn(move || {
        let mut sueltas = 0;
        loop {
            match recibidos.recv_timeout(Duration::from_millis(if PULSADA.load(Relaxed) { 30 } else { 500 })) {
                Ok(aviso) => {
                    sueltas = 0;
                    atender(aviso);
                }
                Err(RecvTimeoutError::Disconnected) => return,
                Err(RecvTimeoutError::Timeout) if !PULSADA.load(Relaxed) => sueltas = 0,
                Err(RecvTimeoutError::Timeout) => {
                    if [VK_LBUTTON, VK_RBUTTON, VK_MBUTTON].into_iter().any(baja) {
                        terminar(Aviso::Combinada); // Control y clic
                    }
                    // Al bloquear el equipo o pasar a una ventana de administrador, Windows no avisa de que se ha soltado.
                    sueltas = if baja(TECLA.load(Relaxed) as u16) { 0 } else { sueltas + 1 };
                    if sueltas > 2 {
                        PULSADA.store(false, Relaxed);
                        terminar(Aviso::Soltada);
                    }
                }
            }
        }
    });
}
