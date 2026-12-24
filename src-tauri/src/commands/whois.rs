use tauri::State;

use crate::services::whois::{WhoisReport, WhoisState};

/// Look up who holds an IP address, a domain or an AS number.
///
/// `query` is validated by the service before anything is sent. An error is a
/// code (`port43:whois.example.net`) that the pane words in the UI language.
#[tauri::command]
pub async fn whois_lookup(
    state: State<'_, WhoisState>,
    query: String,
) -> Result<WhoisReport, String> {
    state.lookup(&query).await.map_err(|e| e.to_string())
}
