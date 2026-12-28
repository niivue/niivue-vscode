use std::time::Duration;

use semver::Version;
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::{
    DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult,
};
use tauri_plugin_updater::{Update, UpdaterExt};

const RELEASES_URL: &str = "https://github.com/niivue/niivue-vscode/releases/latest";

const ASK_AGAIN: &str = "Ask again in 10 minutes";
const INSTALL: &str = "Install and restart";
const NOT_NOW: &str = "Not now";
const ASK_AGAIN_DELAY: Duration = Duration::from_secs(10 * 60);

#[derive(Debug, PartialEq)]
enum Choice {
    AskAgain,
    Install,
    NotNow,
}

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

    let question = install_question(&update.version, cfg!(windows));
    loop {
        match ask_to_install(&app, &question) {
            Choice::Install => break,
            Choice::NotNow => return,
            Choice::AskAgain => wait(ASK_AGAIN_DELAY).await,
        }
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
            NOT_NOW.to_string(),
        ))
        .blocking_show()
}

/// The Windows installer closes every running copy of the app.
fn install_question(version: &str, closes_all_windows: bool) -> String {
    let effect = if closes_all_windows {
        "All open NiiVue windows close, and unsaved work in any of them is lost."
    } else {
        "The app restarts, and unsaved work is lost."
    };
    format!("Version {version} is ready to install. {effect} To save your work first, choose \"{ASK_AGAIN}\".")
}

/// This dialog can open while the user is typing. Enter presses the first
/// button, and closing the dialog counts as the last one, so neither installs.
fn ask_to_install(app: &AppHandle, question: &str) -> Choice {
    let result = dialog(app, question)
        .title("Update available")
        .buttons(MessageDialogButtons::YesNoCancelCustom(
            ASK_AGAIN.to_string(),
            INSTALL.to_string(),
            NOT_NOW.to_string(),
        ))
        .blocking_show_with_result();
    choice(&result)
}

fn choice(result: &MessageDialogResult) -> Choice {
    match result {
        MessageDialogResult::Custom(label) if label == INSTALL => Choice::Install,
        MessageDialogResult::Custom(label) if label == ASK_AGAIN => Choice::AskAgain,
        _ => Choice::NotNow,
    }
}

async fn wait(duration: Duration) {
    let _ = tauri::async_runtime::spawn_blocking(move || std::thread::sleep(duration)).await;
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
    use super::{choice, install_question, is_update, Choice, ASK_AGAIN, INSTALL, NOT_NOW};
    use semver::Version;
    use tauri_plugin_dialog::MessageDialogResult;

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

    #[test]
    fn test_installs_only_on_the_install_button() {
        let custom = |label: &str| choice(&MessageDialogResult::Custom(label.to_string()));
        assert_eq!(custom(INSTALL), Choice::Install);
        assert_eq!(custom(ASK_AGAIN), Choice::AskAgain);
        assert_eq!(custom(NOT_NOW), Choice::NotNow);
        for result in [
            MessageDialogResult::Yes,
            MessageDialogResult::No,
            MessageDialogResult::Ok,
            MessageDialogResult::Cancel,
        ] {
            assert_eq!(choice(&result), Choice::NotNow);
        }
    }

    #[test]
    fn test_says_when_other_windows_close() {
        assert!(install_question("0.5.0", true).contains("All open NiiVue windows close"));
        assert!(!install_question("0.5.0", false).contains("All open"));
    }
}
