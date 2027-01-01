//! The menu that a right click opens. The Edge web engine shows TypeCast's
//! pages, and would offer its own browser commands in text boxes. Only the
//! editing commands of a Windows text box stay.

/// The web engine names each command after its English label: `selectAll`.
#[cfg_attr(not(windows), allow(dead_code))]
const KEPT: [&str; 6] = ["undo", "redo", "cut", "copy", "paste", "selectAll"];

/// The places in the menu to take out. `None` is a separator, and stays only
/// between two commands that stay.
#[cfg_attr(not(windows), allow(dead_code))]
fn unwanted(menu: &[Option<&str>]) -> Vec<usize> {
    let mut out = Vec::new();
    // A separator waits here until a command that stays follows it.
    let mut waiting = None;
    let mut some_stay = false;
    for (i, entry) in menu.iter().enumerate() {
        match entry {
            Some(name) if KEPT.contains(name) => {
                some_stay = true;
                waiting = None;
            }
            Some(_) => out.push(i),
            None if some_stay && waiting.is_none() => waiting = Some(i),
            None => out.push(i),
        }
    }
    out.extend(waiting);
    out.sort_unstable();
    out
}

/// Cuts down the menu of one window. Should the engine not allow it, the only
/// loss is that its own menu stays.
#[cfg(windows)]
pub fn trim(window: &tauri::WebviewWindow) {
    use webview2_com::Microsoft::Web::WebView2::Win32::*;
    use webview2_com::{take_pwstr, ContextMenuRequestedEventHandler};
    use windows_core::{Interface, PWSTR};

    let _ = window.with_webview(|webview| unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else {
            return;
        };
        let Ok(core) = core.cast::<ICoreWebView2_11>() else {
            return;
        };
        let handler = ContextMenuRequestedEventHandler::create(Box::new(|_, args| {
            let Some(args) = args else { return Ok(()) };
            let menu = args.MenuItems()?;
            let mut count = 0;
            menu.Count(&mut count)?;
            let mut names = Vec::new();
            for i in 0..count {
                let item = menu.GetValueAtIndex(i)?;
                let mut kind = COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND::default();
                item.Kind(&mut kind)?;
                names.push(if kind == COREWEBVIEW2_CONTEXT_MENU_ITEM_KIND_SEPARATOR {
                    None
                } else {
                    let mut name = PWSTR::null();
                    item.Name(&mut name)?;
                    Some(take_pwstr(name))
                });
            }
            let names: Vec<Option<&str>> = names.iter().map(Option::as_deref).collect();
            let out = unwanted(&names);
            if out.len() == names.len() {
                // Nothing to offer, so no menu at all.
                return args.SetHandled(true);
            }
            for i in out.into_iter().rev() {
                menu.RemoveValueAtIndex(i as u32)?;
            }
            Ok(())
        }));
        let mut token = 0;
        let _ = core.add_ContextMenuRequested(&handler, &mut token);
    });
}

#[cfg(not(windows))]
pub fn trim(_window: &tauri::WebviewWindow) {}

#[cfg(test)]
mod tests {
    use super::unwanted;

    fn left<'a>(menu: &[Option<&'a str>]) -> Vec<Option<&'a str>> {
        let out = unwanted(menu);
        (0..menu.len())
            .filter(|i| !out.contains(i))
            .map(|i| menu[i])
            .collect()
    }

    #[test]
    fn a_text_box_keeps_its_editing_commands() {
        // Shaped like the menu that the engine offers in the search box.
        let menu = [
            Some("emoji"),
            None,
            Some("importPasswords"),
            None,
            Some("undo"),
            None,
            Some("cut"),
            Some("copy"),
            Some("paste"),
            Some("pasteAndMatchStyle"),
            Some("selectAll"),
            None,
            Some("writingDirection"),
            None,
            Some("moreTools"),
        ];
        assert_eq!(
            left(&menu),
            [
                Some("undo"),
                None,
                Some("cut"),
                Some("copy"),
                Some("paste"),
                Some("selectAll"),
            ]
        );
    }

    #[test]
    fn one_separator_between_what_stays() {
        let menu = [
            Some("copy"),
            None,
            Some("share"),
            None,
            Some("selectAll"),
            None,
            Some("print"),
        ];
        assert_eq!(left(&menu), [Some("copy"), None, Some("selectAll")]);
    }

    #[test]
    fn the_page_menu_goes_altogether() {
        let menu = [Some("back"), Some("reload"), None, Some("print")];
        assert!(left(&menu).is_empty());
    }
}
