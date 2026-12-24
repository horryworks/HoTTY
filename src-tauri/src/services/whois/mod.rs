//! Whois Search: who holds an IP address, a domain or an AS number, and where
//! to report abuse.
//!
//! RDAP answers for every IP range and AS number and for most domains; classic
//! WHOIS on port 43 covers the country domains RDAP does not (`.jp`, `.io`,
//! `.de`). An address is also looked up at RIPEstat for the AS announcing it.
//! Nothing is sent for private addresses and internal names (`query`).

mod port43;
mod query;
mod rdap;

use serde::Serialize;
use thiserror::Error;

use query::Query;
use rdap::RdapClient;

/// Longest raw reply passed to the window, in bytes.
const MAX_RAW: usize = 200 * 1024;

/// The message is a code the pane translates; the part after `:` is the server.
#[derive(Debug, Error, PartialEq, Eq)]
pub enum WhoisError {
    #[error("invalid_query")]
    InvalidQuery,
    #[error("unknown_tld")]
    UnknownTld,
    #[error("unreachable:{0}")]
    Unreachable(String),
    /// Port 43 did not answer. Kept apart because company networks often block it.
    #[error("port43:{0}")]
    Port43(String),
    #[error("rate_limited:{0}")]
    RateLimited(String),
    #[error("bad_reply:{0}")]
    BadReply(String),
}

#[derive(Debug, Default, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum QueryKind {
    Ip,
    Asn,
    #[default]
    Domain,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OriginAs {
    pub asn: u32,
    pub name: String,
}

/// The route covering an address. No AS: nobody announces it.
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Origin {
    pub prefix: Option<String>,
    pub asns: Vec<OriginAs>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RawReply {
    pub source: String,
    pub text: String,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WhoisReport {
    /// What was looked up in the end: `www.example.com` becomes `example.com`.
    pub query: String,
    pub kind: QueryKind,
    pub found: bool,
    /// Set when the query was answered on this PC (`private`, `loopback`, …).
    pub special: Option<&'static str>,
    pub source: Option<String>,
    pub holder: Option<String>,
    /// The registry has a holder on record but does not publish it.
    pub holder_hidden: bool,
    pub network: Option<String>,
    pub country: Option<String>,
    pub range: Option<String>,
    pub cidrs: Vec<String>,
    pub registrar: Option<String>,
    pub abuse: Vec<String>,
    pub contacts: Vec<String>,
    pub created: Option<String>,
    pub expires: Option<String>,
    pub updated: Option<String>,
    pub states: Vec<String>,
    pub name_servers: Vec<String>,
    /// Addresses only. `None` there means the routing lookup failed.
    pub origin: Option<Origin>,
    pub raw: Vec<RawReply>,
    /// The reply had an unknown layout and does not name what was asked. It may
    /// be a complaint about the query (`Malformed request.` for `www.…`).
    #[serde(skip)]
    pub unsure: bool,
}

impl WhoisReport {
    /// Take from `other` only what is still missing.
    fn fill_from(&mut self, other: WhoisReport) {
        self.holder = self.holder.take().or(other.holder);
        self.holder_hidden = self.holder.is_none() && (self.holder_hidden || other.holder_hidden);
        self.registrar = self.registrar.take().or(other.registrar);
        self.created = self.created.take().or(other.created);
        self.expires = self.expires.take().or(other.expires);
        self.updated = self.updated.take().or(other.updated);
        if self.abuse.is_empty() {
            self.abuse = other.abuse;
        }
        if self.name_servers.is_empty() {
            self.name_servers = other.name_servers;
        }
    }

    fn add_raw(&mut self, source: &str, mut text: String) {
        if text.len() > MAX_RAW {
            let mut end = MAX_RAW;
            while !text.is_char_boundary(end) {
                end -= 1;
            }
            text.truncate(end);
            text.push('…');
        }
        self.raw.push(RawReply {
            source: source.to_string(),
            text,
        });
    }
}

fn push_unique(list: &mut Vec<String>, value: &str) {
    if !value.is_empty() && !list.iter().any(|v| v == value) {
        list.push(value.to_string());
    }
}

/// A value a registry actually published, not a privacy placeholder.
fn disclosed(value: &str) -> Option<String> {
    const HIDDEN: [&str; 6] = [
        "REDACTED",
        "DATA PROTECTED",
        "NOT DISCLOSED",
        "GDPR MASKED",
        "WITHHELD FOR PRIVACY",
        "STATUTORY MASKING",
    ];
    let v = value.trim();
    let upper = v.to_uppercase();
    (!v.is_empty() && !HIDDEN.iter().any(|h| upper.contains(h))).then(|| v.to_string())
}

pub struct WhoisState {
    rdap: RdapClient,
}

impl Default for WhoisState {
    fn default() -> Self {
        Self::new()
    }
}

impl WhoisState {
    pub fn new() -> Self {
        Self {
            rdap: RdapClient::new(),
        }
    }

    pub async fn lookup(&self, input: &str) -> Result<WhoisReport, WhoisError> {
        let query = query::parse(input)?;
        let (kind, name) = match &query {
            Query::Ip(ip) => (QueryKind::Ip, ip.to_string()),
            Query::Asn(n) => (QueryKind::Asn, format!("AS{n}")),
            Query::Domain(d) => (QueryKind::Domain, d.clone()),
        };
        if let Some(special) = query::special_use(&query) {
            return Ok(WhoisReport {
                query: name,
                kind,
                special: Some(special),
                ..Default::default()
            });
        }
        let mut report = match &query {
            Query::Domain(d) => self.domain(d).await?,
            Query::Ip(ip) => {
                let (report, origin) = tokio::join!(self.number(&query), self.rdap.origin(*ip));
                let mut report = report?;
                report.origin = origin
                    .inspect_err(|e| log::debug!("[whois] origin lookup failed: {e}"))
                    .ok();
                report
            }
            Query::Asn(_) => self.number(&query).await?,
        };
        report.kind = kind;
        if !report.found {
            report.query = name;
        }
        Ok(report)
    }

    async fn number(&self, query: &Query) -> Result<WhoisReport, WhoisError> {
        match self.rdap.server_for(query).await? {
            Some(server) => self.rdap.lookup(&server, query).await,
            // No registry has been given this range.
            None => Ok(WhoisReport {
                source: Some("data.iana.org".into()),
                ..Default::default()
            }),
        }
    }

    async fn domain(&self, name: &str) -> Result<WhoisReport, WhoisError> {
        let rdap = self
            .rdap
            .server_for(&Query::Domain(name.to_string()))
            .await?;
        let port43 = match rdap {
            Some(_) => None,
            None => {
                let tld = name.rsplit('.').next().unwrap_or_default();
                Some(
                    port43::server_for_tld(tld)
                        .await?
                        .ok_or(WhoisError::UnknownTld)?,
                )
            }
        };
        let mut first_miss = None;
        let mut unsure = None;
        for candidate in query::domain_candidates(name) {
            let report = match (&rdap, &port43) {
                (Some(server), _) => self.rdap.lookup(server, &Query::Domain(candidate)).await?,
                (None, Some(server)) => port43::lookup(server, &candidate).await?,
                (None, None) => return Err(WhoisError::UnknownTld),
            };
            if report.unsure {
                // A shorter name may get a real answer; the last one counts.
                unsure = Some(report);
                continue;
            }
            if report.found {
                return Ok(report);
            }
            unsure = None;
            first_miss.get_or_insert(report);
        }
        unsure.or(first_miss).ok_or(WhoisError::InvalidQuery)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn internal_targets_are_answered_without_asking_anyone() {
        let state = WhoisState::new();
        let r = state.lookup("192.168.1.10").await.unwrap();
        assert_eq!(
            (r.special, r.kind, r.found),
            (Some("private"), QueryKind::Ip, false)
        );
        assert!(r.source.is_none() && r.raw.is_empty());
        assert_eq!(
            state.lookup("not a query").await.unwrap_err(),
            WhoisError::InvalidQuery
        );
    }

    #[test]
    fn privacy_placeholders_are_not_names() {
        for v in [
            "",
            " ",
            "REDACTED FOR PRIVACY",
            "Redacted",
            "Data Protected",
        ] {
            assert_eq!(disclosed(v), None, "{v:?}");
        }
        assert_eq!(disclosed(" Example Inc. ").as_deref(), Some("Example Inc."));
    }

    #[test]
    fn a_long_raw_reply_is_cut_on_a_character() {
        let mut r = WhoisReport::default();
        r.add_raw("s", "é".repeat(MAX_RAW));
        assert!(r.raw[0].text.len() <= MAX_RAW + '…'.len_utf8());
    }

    #[test]
    fn errors_reach_the_window_as_codes() {
        assert_eq!(
            WhoisError::Port43("whois.example.net".into()).to_string(),
            "port43:whois.example.net"
        );
        assert_eq!(WhoisError::InvalidQuery.to_string(), "invalid_query");
    }

    /// Asks the real registries. Run by hand: `cargo test whois::tests::live -- --ignored --nocapture`.
    #[tokio::test]
    #[ignore = "needs the internet"]
    async fn live() {
        let state = WhoisState::new();
        let ask = |s: &'static str| {
            let state = &state;
            async move {
                let r = state.lookup(s).await.unwrap_or_else(|e| panic!("{s}: {e}"));
                println!(
                    "{s} -> {} found={} from={:?}\n  holder={:?} hidden={} registrar={:?} abuse={:?}\n  range={:?} {:?} {:?} origin={:?}\n  {:?} / {:?} ns={:?} raw={}",
                    r.query, r.found, r.source, r.holder, r.holder_hidden, r.registrar, r.abuse, r.range,
                    r.cidrs, r.country, r.origin, r.created, r.expires, r.name_servers, r.raw.len()
                );
                r
            }
        };
        let (v4, v6, asn, com, jp, de, io, none) = tokio::join!(
            ask("8.8.8.8"),
            ask("2001:4860:4860::8888"),
            ask("AS15169"),
            ask("https://www.google.com/"),
            ask("www.google.co.jp"),
            ask("denic.de"),
            ask("github.io"),
            ask("hotty-no-such-name-0001.com"),
        );
        assert_eq!(v4.origin.unwrap().asns[0].asn, 15169);
        assert!(!v4.abuse.is_empty() && v6.found && asn.found);
        assert_eq!(com.query, "google.com");
        assert!(!com.abuse.is_empty());
        assert_eq!(jp.query, "google.co.jp");
        assert!(jp.holder.is_some() && de.found && io.registrar.is_some());
        assert!(!none.found);

        // Registries that answer `www.…` with an error, word a miss as a comment,
        // or hold a record for the suffix itself.
        let (www_io, www_at, no_at, no_pe, no_mx, no_cojp, no_couk, br) = tokio::join!(
            ask("https://www.google.io/"),
            ask("www.google.at"),
            ask("hotty-no-such-name-0001.at"),
            ask("hotty-no-such-name-0001.pe"),
            ask("hotty-no-such-name-0001.mx"),
            ask("hotty-no-such-name-0001.co.jp"),
            ask("hotty-no-such-name-0001.co.uk"),
            ask("200.160.2.3"),
        );
        assert_eq!((www_io.query.as_str(), www_io.found), ("google.io", true));
        assert_eq!((www_at.query.as_str(), www_at.found), ("google.at", true));
        for r in [no_at, no_pe, no_mx, no_cojp, no_couk] {
            assert!(!r.found, "{}", r.query);
        }
        assert_eq!(br.cidrs, ["200.160.0.0/20"]);
    }
}
