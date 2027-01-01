//! Ventana de escritorio de Jarvis. Arranca `servidor.ts`, muestra su página y lo cierra al salir.
#![windows_subsystem = "windows"]

use std::{
    fs::File,
    net::{SocketAddr, TcpStream},
    os::windows::process::CommandExt,
    path::Path,
    process::{Child, Command, Stdio},
    thread::sleep,
    time::{Duration, Instant},
};

use tauri::{Manager, WebviewUrl, WebviewWindowBuilder, window::Color};

const PUERTO: u16 = 8770;
const ESPERA: Duration = Duration::from_secs(15);
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
/// Carpeta `interfaz/`: el ejecutable es personal y se usa desde el propio repositorio.
const INTERFAZ: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/..");

fn en_marcha() -> bool {
    let direccion = SocketAddr::from(([127, 0, 0, 1], PUERTO));
    TcpStream::connect_timeout(&direccion, Duration::from_millis(200)).is_ok()
}

/// Devuelve el proceso arrancado, o `None` si ya había un servidor en marcha.
///
/// El servidor se cierra cuando termina su entrada estándar. Así tampoco queda huérfano
/// si la ventana se cierra a la fuerza.
fn arrancar_servidor() -> Result<Option<Child>, String> {
    if en_marcha() {
        return Ok(None);
    }
    let carpeta = Path::new(INTERFAZ);
    let registro = File::create(carpeta.join("jarvis.log")).map_err(|e| format!("No se puede crear jarvis.log: {e}"))?;
    let errores = registro.try_clone().map_err(|e| e.to_string())?;
    let mut servidor = Command::new("node")
        .arg("servidor.ts")
        .current_dir(carpeta)
        .env("JARVIS_VENTANA", "1")
        .stdin(Stdio::piped())
        .stdout(registro)
        .stderr(errores)
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("No se puede ejecutar Node: {e}"))?;

    let inicio = Instant::now();
    while !en_marcha() {
        if let Ok(Some(estado)) = servidor.try_wait() {
            return Err(format!("El servidor se ha cerrado al arrancar ({estado}). Consulte interfaz/jarvis.log."));
        }
        if inicio.elapsed() > ESPERA {
            let _ = servidor.kill();
            return Err("El servidor no responde. Consulte interfaz/jarvis.log.".into());
        }
        sleep(Duration::from_millis(50));
    }
    Ok(Some(servidor))
}

fn mostrar_error(mensaje: &str) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{MB_ICONERROR, MessageBoxW};
    let ancho = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
    let (texto, titulo) = (ancho(mensaje), ancho("Jarvis"));
    // SAFETY: ambas cadenas terminan en cero y viven hasta que se cierra el cuadro.
    unsafe { MessageBoxW(std::ptr::null_mut(), texto.as_ptr(), titulo.as_ptr(), MB_ICONERROR) };
}

fn main() {
    let resultado = tauri::Builder::default()
        // Debe ser el primer complemento: una segunda ejecución solo trae la ventana al frente.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(ventana) = app.get_webview_window("principal") {
                let _ = ventana.unminimize();
                let _ = ventana.set_focus();
            }
        }))
        .setup(|app| {
            let servidor = match arrancar_servidor() {
                Ok(servidor) => servidor,
                Err(mensaje) => {
                    mostrar_error(&mensaje);
                    std::process::exit(1);
                }
            };
            // Mantiene abierta la entrada del servidor mientras viva la aplicación.
            app.manage(servidor);
            let pagina = format!("http://127.0.0.1:{PUERTO}/").parse()?;
            WebviewWindowBuilder::new(app, "principal", WebviewUrl::External(pagina))
                .title("Jarvis")
                .inner_size(1280.0, 820.0)
                .min_inner_size(420.0, 600.0)
                .center()
                .maximized(true)
                .theme(Some(tauri::Theme::Dark))
                .background_color(Color(2, 7, 13, 255))
                // En Windows, el arrastre propio de Tauri impide que la página reciba los archivos.
                .disable_drag_drop_handler()
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!());
    if let Err(e) = resultado {
        mostrar_error(&format!("No se puede abrir la ventana: {e}"));
    }
}
