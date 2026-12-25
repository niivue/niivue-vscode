use semver::Version;
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_updater::{Update, UpdaterExt};

const RELEASES_URL: &str = "https://github.com/niivue/niivue-vscode/releases/latest";

/// Whether to offer a release: only a newer stable one. Betas are installed by
/// hand and lead to their stable.
pub fn is_update(current: &Version, offered: &Version) -> bool {
    offered.pre.is_empty() && offered > current
}

/// Look for a newer release, and download and install it if the user agrees.
/// A failed check stays silent, so that the app starts the same way offline.
pub async fn offer_update(app: AppHandle) {
    let update = match check(&app).await {
        Ok(Some(update)) => update,
        Ok(None) => return,
        Err(error) => {
            eprintln!("Could not check for updates: {error}");
            return;
        }
    };
    let question = format!(
        "Version {} is available, you have {}. Download it now?",
        update.version, update.current_version
    );
    if !confirm(&app, &question, "Download") {
        return;
    }

    let title = window_title(&app);
    set_window_title(
        &app,
        &format!("{title} - downloading update {}", update.version),
    );
    let download = update.download(|_, _| {}, || {}).await;
    set_window_title(&app, &title);
    let installer = match download {
        Ok(installer) => installer,
        Err(error) => return show_error(&app, &error),
    };

    let question = format!(
        "Version {} is ready to install. The app restarts and unsaved work is lost. To save it first, choose Not now; the update is offered again at the next start.",
        update.version
    );
    if !confirm(&app, &question, "Install and restart") {
        return;
    }
    // On Windows this ends the app, and the installer starts it again.
    match update.install(installer) {
        Ok(()) => app.restart(),
        Err(error) => show_error(&app, &error),
    }
}

async fn check(app: &AppHandle) -> tauri_plugin_updater::Result<Option<Update>> {
    app.updater()?.check().await
}

fn confirm(app: &AppHandle, question: &str, yes: &str) -> bool {
    dialog(app, question)
        .title("Update available")
        .buttons(MessageDialogButtons::OkCancelCustom(
            yes.to_string(),
            "Not now".to_string(),
        ))
        .blocking_show()
}

fn show_error(app: &AppHandle, error: &tauri_plugin_updater::Error) {
    dialog(
        app,
        &format!("{error}\n\nYou can download the new version from {RELEASES_URL}"),
    )
    .title("Could not install the update")
    .kind(MessageDialogKind::Error)
    .blocking_show();
}

fn dialog(app: &AppHandle, message: &str) -> tauri_plugin_dialog::MessageDialogBuilder<tauri::Wry> {
    let dialog = app.dialog().message(message);
    match app.get_webview_window("main") {
        Some(window) => dialog.parent(&window),
        None => dialog,
    }
}

fn window_title(app: &AppHandle) -> String {
    app.get_webview_window("main")
        .and_then(|window| window.title().ok())
        .unwrap_or_default()
}

fn set_window_title(app: &AppHandle, title: &str) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_title(title);
    }
}

#[cfg(test)]
mod tests {
    use super::is_update;
    use semver::Version;

    fn offered(current: &str, offered: &str) -> bool {
        is_update(
            &Version::parse(current).unwrap(),
            &Version::parse(offered).unwrap(),
        )
    }

    #[test]
    fn test_offers_a_newer_stable() {
        assert!(offered("0.4.1", "0.5.0"));
        assert!(offered("0.9.0", "0.10.0"));
    }

    #[test]
    fn test_never_offers_a_beta() {
        assert!(!offered("0.4.1", "0.5.0-beta.180"));
        assert!(!offered("0.5.0-beta.180", "0.5.0-beta.181"));
    }

    #[test]
    fn test_moves_a_beta_to_its_stable() {
        assert!(offered("0.5.0-beta.180", "0.5.0"));
        assert!(!offered("0.5.0-beta.180", "0.4.1"));
    }

    #[test]
    fn test_ignores_the_same_and_older_versions() {
        assert!(!offered("0.5.0", "0.5.0"));
        assert!(!offered("0.5.0", "0.4.1"));
    }
}
