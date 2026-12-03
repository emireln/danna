// Mirrors electron/i18n.cjs: tray menu labels and tray notice in EN and PT-BR.
pub struct ShellText {
    pub open: &'static str,
    pub learn: &'static str,
    pub review: &'static str,
    pub quit: &'static str,
    pub hint: &'static str,
}

const EN: ShellText = ShellText {
    open: "Open Danna",
    learn: "Continue learning",
    review: "Quick review",
    quit: "Quit Danna",
    hint: "Danna is still running. Click the tray icon to open it again.",
};

const PT: ShellText = ShellText {
    open: "Abrir o Danna",
    learn: "Continuar estudando",
    review: "Revisão rápida",
    quit: "Sair do Danna",
    hint: "O Danna continua aberto. Clique no ícone da bandeja para abri-lo de novo.",
};

pub fn shell_language(saved: Option<&str>, system_locale: Option<&str>) -> &'static str {
    match saved {
        Some("en") => "en",
        Some("pt") => "pt",
        _ => {
            if system_locale
                .unwrap_or("")
                .to_ascii_lowercase()
                .starts_with("pt")
            {
                "pt"
            } else {
                "en"
            }
        }
    }
}

pub fn shell_text(language: &str) -> &'static ShellText {
    if language == "pt" {
        &PT
    } else {
        &EN
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn follows_saved_then_system_locale() {
        assert_eq!(shell_language(Some("pt"), Some("en-US")), "pt");
        assert_eq!(shell_language(Some("en"), Some("pt-BR")), "en");
        assert_eq!(shell_language(None, Some("pt-BR")), "pt");
        assert_eq!(shell_language(None, Some("en-US")), "en");
        assert_eq!(shell_text("pt").open, "Abrir o Danna");
        assert_eq!(shell_text("en").open, "Open Danna");
    }
}
