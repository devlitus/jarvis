//! Aplicación de escritorio de Jarvis. Arranca `servidor.ts`, muestra la figura y lo cierra al salir.
//!
//! La ventana principal (conversación, archivos y ajustes) está oculta hasta que se pide desde el icono junto al reloj,
//! pero su página es siempre la que dicta, escucha y decide. La figura y el panel (`figura.rs`) solo muestran lo que ella dice.
#![windows_subsystem = "windows"]

mod escritorio;
mod figura;
mod huesped;
mod tecla;

use std::{
    env,
    fs::{self, File},
    net::{SocketAddr, TcpStream},
    os::windows::process::CommandExt,
    path::PathBuf,
    process::{Child, Command, Stdio},
    thread::sleep,
    time::{Duration, Instant},
};

use tauri::{
    AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder, WindowEvent,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    webview::PageLoadEvent,
    window::Color,
};

const ESPERA: Duration = Duration::from_secs(15);
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
/// Carpeta `interfaz/` del repositorio, para el ejecutable que se usa sin instalar.
const INTERFAZ: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/..");
/// Opciones del navegador, iguales en todas las ventanas porque comparten perfil. Las dos primeras son las que pone Tauri;
/// las demás evitan que la página principal se ralentice por estar oculta, que retrasaría el dictado.
pub const NAVEGADOR: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required \
    --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows";

/// El mismo que lee `servidor.ts`.
fn puerto() -> u16 {
    env::var("JARVIS_PUERTO").ok().and_then(|p| p.parse().ok()).unwrap_or(8770)
}

/// Dónde están las piezas que arranca la ventana.
struct Programa {
    interfaz: PathBuf,
    node: PathBuf,
    registro: PathBuf,
}

/// Instalado, el programa lleva consigo `programa/`, con su propio Node, y escribe el registro en los datos del usuario.
fn programa() -> Result<Programa, String> {
    let propio = env::current_exe().ok().and_then(|e| Some(e.parent()?.join("programa")));
    if let Some(propio) = propio.filter(|p| p.join("bin/node.exe").exists()) {
        // La misma carpeta que DATOS, en carpetas.ts.
        let datos = match env::var_os("JARVIS_DATOS").filter(|d| !d.is_empty()) {
            Some(datos) => PathBuf::from(datos),
            None => env::home_dir().ok_or("No se encuentra la carpeta del usuario")?.join(".jarvis"),
        };
        fs::create_dir_all(&datos).map_err(|e| format!("No se puede crear {}: {e}", datos.display()))?;
        return Ok(Programa { interfaz: propio.join("interfaz"), node: propio.join("bin/node.exe"), registro: datos.join("jarvis.log") });
    }
    let interfaz = PathBuf::from(INTERFAZ);
    // Otra instancia, con otro puerto, no debe borrar el registro de la principal.
    let registro = interfaz.join(if puerto() == 8770 { "jarvis.log".into() } else { format!("jarvis-{}.log", puerto()) });
    Ok(Programa { registro, node: "node".into(), interfaz })
}

fn en_marcha() -> bool {
    let direccion = SocketAddr::from(([127, 0, 0, 1], puerto()));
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
    let Programa { interfaz, node, registro: ruta } = programa()?;
    let registro = File::create(&ruta).map_err(|e| format!("No se puede crear {}: {e}", ruta.display()))?;
    let errores = registro.try_clone().map_err(|e| e.to_string())?;
    let mut orden = Command::new(node);
    if let Ok(propio) = env::current_exe() {
        orden.env("JARVIS_EXE", propio); // con él mueve las ventanas: escritorio.ts
    }
    let mut servidor = orden
        .arg("servidor.ts")
        .current_dir(interfaz)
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
            return Err(format!("El servidor se ha cerrado al arrancar ({estado}). Consulte {}.", ruta.display()));
        }
        if inicio.elapsed() > ESPERA {
            let _ = servidor.kill();
            return Err(format!("El servidor no responde. Consulte {}.", ruta.display()));
        }
        sleep(Duration::from_millis(50));
    }
    Ok(Some(servidor))
}

fn mostrar_error(mensaje: &str) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{MB_ICONERROR, MessageBoxW};
    let (texto, titulo) = (escritorio::ancho(mensaje), escritorio::ancho("Jarvis"));
    // SAFETY: ambas cadenas terminan en cero y viven hasta que se cierra el cuadro.
    unsafe { MessageBoxW(std::ptr::null_mut(), texto.as_ptr(), titulo.as_ptr(), MB_ICONERROR) };
}

/// Trae al frente la conversación, a pantalla completa y sin marco.
pub fn mostrar(app: &AppHandle) {
    if let Some(ventana) = app.get_webview_window("principal") {
        if !ventana.is_fullscreen().unwrap_or(false) {
            let _ = ventana.set_fullscreen(true); // antes de mostrarla, para que no se la vea crecer
        }
        let _ = ventana.show();
        let _ = ventana.unminimize();
        let _ = ventana.set_focus();
        huesped::recuperar(app);
        let _ = ventana.eval("window.mostrada?.(true)");
    }
}

/// Oculta la conversación: queda la figura. La página sigue en marcha.
fn esconder(app: &AppHandle) {
    if let Some(ventana) = app.get_webview_window("principal") {
        huesped::guardar(); // antes de ocultarla, para que la figura no lo vea ocupando el centro
        let _ = ventana.hide();
        let _ = ventana.eval("window.mostrada?.(false)");
    }
}

/// Icono junto al reloj: abre la conversación y permite salir.
fn crear_icono(app: &AppHandle) -> tauri::Result<()> {
    let menu = Menu::with_items(app, &[
        &MenuItem::with_id(app, "abrir", "Abrir la interfaz ampliada", true, None::<&str>)?,
        &MenuItem::with_id(app, "salir", "Salir de Jarvis", true, None::<&str>)?,
    ])?;
    let mut icono = TrayIconBuilder::new()
        .tooltip("Jarvis")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, e| match e.id().as_ref() {
            "abrir" => mostrar(app),
            "salir" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|icono, e| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                mostrar(icono.app_handle());
            }
        });
    if let Some(imagen) = app.default_window_icon() {
        icono = icono.icon(imagen.clone());
    }
    icono.build(app)?;
    Ok(())
}

fn main() {
    if env::args().nth(1).as_deref() == Some("--escritorio") {
        return escritorio::atender();
    }
    let resultado = tauri::Builder::default()
        // Debe ser el primer complemento: una segunda ejecución solo trae la ventana al frente o, con --compactar, la oculta.
        // Así la abre y la cierra escritorio.ts cuando el usuario lo pide de palabra, y así le pasa el huésped (huesped.rs).
        .plugin(tauri_plugin_single_instance::init(|app, argumentos, _| {
            if huesped::recibir(app, &argumentos) {
            } else if argumentos.iter().any(|a| a == "--compactar") {
                esconder(app)
            } else {
                mostrar(app)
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
            let direccion = format!("http://127.0.0.1:{}/", puerto());
            let principal = WebviewWindowBuilder::new(app, "principal", WebviewUrl::External(direccion.parse()?))
                .title("Jarvis")
                .inner_size(1280.0, 820.0)
                .min_inner_size(420.0, 600.0)
                .center()
                .visible(false)
                .focused(false)
                .theme(Some(tauri::Theme::Dark))
                .background_color(Color(2, 7, 13, 255))
                // En Windows, el arrastre propio de Tauri impide que la página reciba los archivos.
                .disable_drag_drop_handler()
                .additional_browser_args(NAVEGADOR)
                // Oculta, su retrato no se dibuja: ocuparía la tarjeta gráfica para nada.
                .on_page_load(|ventana, carga| {
                    if carga.event() == PageLoadEvent::Finished {
                        let _ = ventana.eval(format!("window.mostrada?.({})", ventana.is_visible().unwrap_or(true)));
                    }
                })
                // Con otro título, la página necesita que se la vea: primera preparación o permiso para el micrófono.
                .on_document_title_changed(|ventana, titulo| {
                    if titulo.starts_with("Jarvis: ") {
                        mostrar(ventana.app_handle());
                    }
                })
                .build()?;
            // Cerrarla (no tiene botones, pero sirve Alt+F4) solo la oculta: se sale desde el icono junto al reloj.
            let esta = app.handle().clone();
            principal.on_window_event(move |e| {
                if let WindowEvent::CloseRequested { api, .. } = e {
                    api.prevent_close();
                    esconder(&esta);
                }
            });
            crear_icono(app.handle())?;
            huesped::preparar(principal.hwnd()?.0 as _);
            figura::crear(app.handle(), &direccion)?;
            tecla::vigilar(move |aviso| {
                let _ = principal.eval(match aviso {
                    tecla::Aviso::Pulsada => "window.tecla?.('pulsada')",
                    tecla::Aviso::Soltada => "window.tecla?.('soltada')",
                    tecla::Aviso::Combinada => "window.tecla?.('combinada')",
                });
            });
            Ok(())
        })
        .build(tauri::generate_context!());
    match resultado {
        Ok(app) => app.run(|_, e| {
            if let RunEvent::Exit = e {
                huesped::liberar();
            }
        }),
        Err(e) => mostrar_error(&format!("No se puede abrir la ventana: {e}")),
    }
}
