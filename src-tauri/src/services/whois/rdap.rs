//! RDAP (RFC 9083), the JSON successor of WHOIS: every IP range and AS number,
//! and the domains whose registry IANA lists.
//!
//! Which server to ask comes from IANA's own directory (RFC 9224), not from a
//! redirect service such as rdap.org: that one answered with an HTML page
//! instead of JSON while this was being built.

use std::collections::HashMap;
use std::net::IpAddr;
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::Value;
use tokio::sync::Mutex;

use super::query::{special_use, Query};
use super::{disclosed, push_unique, Origin, OriginAs, WhoisError, WhoisReport};

const DIRECTORY_TTL: Duration = Duration::from_secs(24 * 60 * 60);
const MAX_BODY: usize = 2 * 1024 * 1024;
const RIPESTAT: &str = "stat.ripe.net";

pub struct RdapClient {
    http: reqwest::Client,
    directory: Mutex<HashMap<&'static str, (Instant, Arc<Value>)>>,
}

impl RdapClient {
    pub fn new() -> Self {
        // Registries hand a query on to each other by redirect (ARIN → APNIC).
        // Every hop has to stay on HTTPS.
        let redirect = reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() > 5 || !is_public_https(attempt.url()) {
                attempt.stop()
            } else {
                attempt.follow()
            }
        });
        let http = reqwest::Client::builder()
            .redirect(redirect)
            .https_only(true)
            .connect_timeout(Duration::from_secs(8))
            .timeout(Duration::from_secs(15))
            .user_agent(concat!("HoTTY/", env!("CARGO_PKG_VERSION")))
            .build()
            .unwrap_or_else(|e| {
                log::warn!("[whois] Falling back to a default HTTP client: {e}");
                reqwest::Client::new()
            });
        Self {
            http,
            directory: Mutex::new(HashMap::new()),
        }
    }

    /// The RDAP server for a query, or `None` when IANA lists none.
    pub async fn server_for(&self, query: &Query) -> Result<Option<String>, WhoisError> {
        let file = match query {
            Query::Ip(IpAddr::V4(_)) => "ipv4",
            Query::Ip(IpAddr::V6(_)) => "ipv6",
            Query::Asn(_) => "asn",
            Query::Domain(_) => "dns",
        };
        let directory = self.directory(file).await?;
        Ok(find_server(&directory, query))
    }

    async fn directory(&self, file: &'static str) -> Result<Arc<Value>, WhoisError> {
        if let Some((at, v)) = self.directory.lock().await.get(file) {
            if at.elapsed() < DIRECTORY_TTL {
                return Ok(v.clone());
            }
        }
        let url = format!("https://data.iana.org/rdap/{file}.json");
        let (_, v) = self
            .get(&url)
            .await?
            .ok_or_else(|| WhoisError::BadReply("data.iana.org".into()))?;
        let v = Arc::new(v);
        self.directory
            .lock()
            .await
            .insert(file, (Instant::now(), v.clone()));
        Ok(v)
    }

    /// Ask `server` (a base URL from the directory).
    pub async fn lookup(&self, server: &str, query: &Query) -> Result<WhoisReport, WhoisError> {
        let (path, name) = match query {
            Query::Ip(ip) => (format!("ip/{ip}"), ip.to_string()),
            Query::Asn(n) => (format!("autnum/{n}"), format!("AS{n}")),
            Query::Domain(d) => (format!("domain/{d}"), d.clone()),
        };
        let base = server.trim_end_matches('/');
        let Some((host, json)) = self.get(&format!("{base}/{path}")).await? else {
            return Ok(WhoisReport {
                query: name,
                source: host_of(server),
                ..Default::default()
            });
        };
        let is_domain = matches!(query, Query::Domain(_));
        let mut report = if is_domain {
            read_domain(&json)
        } else {
            read_number(&json)
        };
        report.query = name;
        report.source = Some(host.clone());
        report.add_raw(&host, pretty(&json));

        // A registry like Verisign knows only the registrar. The registrar's own
        // answer may name the holder; without it the rest still stands.
        if is_domain && report.holder.is_none() {
            if let Some(url) = registrar_link(&json, &host) {
                match self.get(&url).await {
                    Ok(Some((host, json))) => {
                        report.fill_from(read_domain(&json));
                        report.add_raw(&host, pretty(&json));
                    }
                    Ok(None) => {}
                    Err(e) => log::debug!("[whois] registrar lookup failed: {e}"),
                }
            }
        }
        Ok(report)
    }

    /// The AS that announces an address right now. This is routing data, which
    /// registries do not hold, so it comes from RIPEstat.
    pub async fn origin(&self, ip: IpAddr) -> Result<Origin, WhoisError> {
        let url = format!("https://{RIPESTAT}/data/prefix-overview/data.json?resource={ip}");
        let bad = || WhoisError::BadReply(RIPESTAT.into());
        let (_, json) = self.get(&url).await?.ok_or_else(bad)?;
        read_origin(&json).ok_or_else(bad)
    }

    /// GET a JSON document. `None`: the server has no such object.
    async fn get(&self, url: &str) -> Result<Option<(String, Value)>, WhoisError> {
        let asked = host_of(url).unwrap_or_default();
        let unreachable = |e: reqwest::Error| {
            log::debug!("[whois] {asked}: {}", e.without_url());
            WhoisError::Unreachable(asked.clone())
        };
        let mut resp = self
            .http
            .get(url)
            .header("Accept", "application/rdap+json, application/json")
            .send()
            .await
            .map_err(unreachable)?;
        let host = resp.url().host_str().unwrap_or(&asked).to_string();
        match resp.status().as_u16() {
            200 => {}
            // Some registries call `www.example.org` a bad request, not a miss.
            400 | 404 | 422 => return Ok(None),
            429 => return Err(WhoisError::RateLimited(host)),
            _ => return Err(WhoisError::BadReply(host)),
        }
        let mut body = Vec::new();
        while let Some(chunk) = resp.chunk().await.map_err(unreachable)? {
            if body.len() + chunk.len() > MAX_BODY {
                return Err(WhoisError::BadReply(host));
            }
            body.extend_from_slice(&chunk);
        }
        match serde_json::from_slice::<Value>(&body) {
            Ok(v) if v.is_object() => Ok(Some((host, without_controls(v)))),
            _ => Err(WhoisError::BadReply(host)),
        }
    }
}

/// Values can be copied and then pasted into a terminal, where a line break
/// from the remote side would run what follows it. Port 43 text gets the same.
fn without_controls(value: Value) -> Value {
    match value {
        Value::String(s) => Value::String(s.replace(char::is_control, " ")),
        Value::Array(a) => a.into_iter().map(without_controls).collect(),
        Value::Object(o) => o
            .into_iter()
            .map(|(k, v)| (k, without_controls(v)))
            .collect(),
        other => other,
    }
}

fn host_of(url: &str) -> Option<String> {
    reqwest::Url::parse(url)
        .ok()?
        .host_str()
        .map(str::to_string)
}

fn pretty(json: &Value) -> String {
    serde_json::to_string_pretty(json).unwrap_or_default()
}

/// An `https://` URL naming a public host: not an address, not an internal name.
fn is_public_https(url: &reqwest::Url) -> bool {
    url.scheme() == "https"
        && matches!(
            url.host_str().map(super::query::parse),
            Some(Ok(q @ Query::Domain(_))) if special_use(&q).is_none()
        )
}

fn strings(v: &Value) -> impl Iterator<Item = &str> {
    v.as_array().into_iter().flatten().filter_map(Value::as_str)
}

/// Directory shape: `{"services": [[["8.0.0.0/8", …], ["https://…/", …]], …]}`.
fn find_server(directory: &Value, query: &Query) -> Option<String> {
    let mut best: Option<(u32, &str)> = None;
    for service in directory["services"].as_array()? {
        let Some(url) = strings(&service[1])
            .find(|u| reqwest::Url::parse(u).is_ok_and(|u| is_public_https(&u)))
        else {
            continue;
        };
        for key in strings(&service[0]) {
            let Some(score) = match_score(key, query) else {
                continue;
            };
            if best.is_none_or(|(b, _)| score > b) {
                best = Some((score, url));
            }
        }
    }
    best.map(|(_, url)| url.to_string())
}

/// How specifically a directory key covers the query (the longest prefix wins).
fn match_score(key: &str, query: &Query) -> Option<u32> {
    match query {
        Query::Ip(ip) => {
            let (net, len) = key.split_once('/')?;
            let len: u32 = len.parse().ok()?;
            let (net, ip, bits) = match (net.parse().ok()?, ip) {
                (IpAddr::V4(n), IpAddr::V4(i)) => {
                    (u128::from(n.to_bits()), u128::from(i.to_bits()), 32u32)
                }
                (IpAddr::V6(n), IpAddr::V6(i)) => (n.to_bits(), i.to_bits(), 128),
                _ => return None,
            };
            let shift = bits.checked_sub(len)?;
            // A shift by the full width (a /0) overflows, and matches everything.
            (net.checked_shr(shift).unwrap_or(0) == ip.checked_shr(shift).unwrap_or(0))
                .then_some(len)
        }
        Query::Asn(asn) => {
            let (from, to) = key.split_once('-').unwrap_or((key, key));
            (from.parse::<u32>().ok()?..=to.parse().ok()?)
                .contains(asn)
                .then_some(1)
        }
        Query::Domain(name) => {
            let tld = name.rsplit('.').next()?;
            key.eq_ignore_ascii_case(tld).then_some(1)
        }
    }
}

/// An IP network or an AS number.
fn read_number(json: &Value) -> WhoisReport {
    let name = json["name"].as_str().map(str::to_string);
    let mut r = common(json);
    r.holder = holder(json)
        // APNIC networks name nobody as registrant; their description does.
        .or_else(|| {
            json["remarks"]
                .as_array()?
                .iter()
                .find(|m| {
                    m["title"]
                        .as_str()
                        .is_some_and(|t| t.eq_ignore_ascii_case("description"))
                })
                .and_then(|m| {
                    strings(&m["description"])
                        .map(str::trim)
                        .find(|s| !s.is_empty())
                })
                .map(str::to_string)
        })
        .or_else(|| name.clone());
    r.network = name;
    r.country = json["country"].as_str().map(str::to_string);
    if let (Some(a), Some(b)) = (json["startAddress"].as_str(), json["endAddress"].as_str()) {
        r.range = Some(format!("{a} - {b}"));
    }
    for c in json["cidr0_cidrs"].as_array().into_iter().flatten() {
        let prefix = c["v4prefix"].as_str().or(c["v6prefix"].as_str());
        // registro.br sends the length as a string.
        let len = &c["length"];
        let len = len.as_u64().or_else(|| len.as_str()?.parse().ok());
        if let (Some(p), Some(len)) = (prefix, len) {
            push_unique(&mut r.cidrs, &format!("{p}/{len}"));
        }
    }
    r
}

fn read_domain(json: &Value) -> WhoisReport {
    let mut r = common(json);
    r.holder = holder(json);
    let registrant = find_role(json, "registrant");
    r.holder_hidden = r.holder.is_none() && registrant.is_some();
    r.registrar = find_role(json, "registrar").and_then(display_name);
    for ns in json["nameservers"].as_array().into_iter().flatten() {
        if let Some(n) = ns["ldhName"].as_str() {
            push_unique(&mut r.name_servers, &n.to_ascii_lowercase());
        }
    }
    r
}

/// The parts every RDAP object has.
fn common(json: &Value) -> WhoisReport {
    let mut r = WhoisReport {
        found: true,
        ..Default::default()
    };
    collect_abuse(json, 0, &mut r.abuse);
    for s in strings(&json["status"]) {
        push_unique(&mut r.states, s);
    }
    for e in json["events"].as_array().into_iter().flatten() {
        let date = e["eventDate"].as_str().map(str::to_string);
        match e["eventAction"].as_str() {
            Some("registration") => r.created = date,
            Some("expiration") => r.expires = date,
            Some("last changed") => r.updated = date,
            _ => {}
        }
    }
    r
}

fn has_role(entity: &Value, role: &str) -> bool {
    strings(&entity["roles"]).any(|r| r == role)
}

fn find_role<'a>(json: &'a Value, role: &str) -> Option<&'a Value> {
    json["entities"]
        .as_array()?
        .iter()
        .find(|e| has_role(e, role))
}

/// Who holds the object. RIPE also lists the maintainer (`…-MNT`), a database
/// login rather than an owner, as a registrant.
fn holder(json: &Value) -> Option<String> {
    json["entities"]
        .as_array()?
        .iter()
        .filter(|e| has_role(e, "registrant"))
        .filter_map(display_name)
        .find(|n| !n.to_ascii_uppercase().ends_with("-MNT"))
}

/// The organisation on a contact card, or else its name.
fn display_name(entity: &Value) -> Option<String> {
    ["org", "fn"]
        .iter()
        .find_map(|k| vcard(entity, k).find_map(disclosed))
}

/// jCard: `["vcard", [["fn", {}, "text", "Example"], …]]`.
fn vcard<'a>(entity: &'a Value, key: &'a str) -> impl Iterator<Item = &'a str> {
    entity["vcardArray"][1]
        .as_array()
        .into_iter()
        .flatten()
        .filter(move |p| p[0].as_str() == Some(key))
        .filter_map(|p| p[3].as_str())
}

/// Abuse desks sit at any depth: ARIN nests them in the holder, domain
/// registries in the registrar.
fn collect_abuse(node: &Value, depth: u8, out: &mut Vec<String>) {
    if depth > 4 {
        return;
    }
    for e in node["entities"].as_array().into_iter().flatten() {
        if has_role(e, "abuse") {
            for key in ["email", "tel"] {
                for v in vcard(e, key).filter_map(disclosed) {
                    push_unique(out, v.strip_prefix("tel:").unwrap_or(&v));
                }
            }
        }
        collect_abuse(e, depth + 1, out);
    }
}

/// The registrar's record of the same domain, when the registry links to one.
fn registrar_link(json: &Value, registry_host: &str) -> Option<String> {
    json["links"].as_array()?.iter().find_map(|l| {
        if l["rel"].as_str() != Some("related")
            || l["type"].as_str() != Some("application/rdap+json")
        {
            return None;
        }
        let url = reqwest::Url::parse(l["href"].as_str()?).ok()?;
        (is_public_https(&url) && url.host_str() != Some(registry_host)).then(|| url.to_string())
    })
}

fn read_origin(json: &Value) -> Option<Origin> {
    let data = json.get("data")?;
    if !data["announced"].as_bool()? {
        return Some(Origin::default());
    }
    let asns = data["asns"]
        .as_array()?
        .iter()
        .filter_map(|a| {
            Some(OriginAs {
                asn: u32::try_from(a["asn"].as_u64()?).ok()?,
                name: a["holder"].as_str().unwrap_or_default().to_string(),
            })
        })
        .collect();
    Some(Origin {
        prefix: data["resource"].as_str().map(str::to_string),
        asns,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn q(s: &str) -> Query {
        super::super::query::parse(s).unwrap()
    }

    #[test]
    fn control_characters_never_reach_a_value() {
        let v = without_controls(json!({"entities": [{"roles": ["abuse"], "vcardArray":
            ["vcard", [["email", {}, "text", "a@example.net\r\nreload\u{1b}[0m\u{9b}"]]]}], "n": 1}));
        let mut out = Vec::new();
        collect_abuse(&v, 0, &mut out);
        assert_eq!(out.len(), 1);
        assert!(!out[0].chars().any(char::is_control), "{out:?}");
        assert_eq!(v["n"], 1);
    }

    #[test]
    fn picks_the_server_that_covers_the_query() {
        let d = json!({"services": [
            [["8.0.0.0/8", "2600::/12", "1-1876", "com"], ["http://a.example.net/", "https://a.example.net/"]],
            [["8.8.0.0/16", "2001:200::/23", "4608-4865", "7"], ["https://b.example.net/"]],
            [["9.0.0.0/8"], ["http://plain.example.net/"]],
        ]});
        let find = |s: &str| find_server(&d, &q(s));
        assert_eq!(find("8.1.1.1").as_deref(), Some("https://a.example.net/"));
        assert_eq!(
            find("8.8.8.8").as_deref(),
            Some("https://b.example.net/"),
            "longest prefix wins"
        );
        assert_eq!(
            find("2001:200::1").as_deref(),
            Some("https://b.example.net/")
        );
        assert_eq!(find("AS4700").as_deref(), Some("https://b.example.net/"));
        assert_eq!(
            find("example.com").as_deref(),
            Some("https://a.example.net/")
        );
        assert_eq!(find("9.1.1.1"), None, "plain HTTP is never used");
        assert_eq!(find("example.jp"), None);
        assert_eq!(find("AS9999"), None);
    }

    #[test]
    fn a_zero_length_prefix_matches_without_overflowing() {
        assert_eq!(match_score("0.0.0.0/0", &q("8.8.8.8")), Some(0));
        assert_eq!(match_score("::/0", &q("2600::1")), Some(0));
        assert_eq!(match_score("0.0.0.0/33", &q("8.8.8.8")), None);
    }

    #[test]
    fn reads_a_network_with_a_nested_abuse_desk() {
        let r = read_number(&json!({
            "name": "EXAMPLE", "startAddress": "198.51.100.0", "endAddress": "198.51.100.255",
            "cidr0_cidrs": [{"v4prefix": "198.51.100.0", "length": 24}, {"v4prefix": "203.0.113.0", "length": "24"}],
            "entities": [
                {"roles": ["registrant"], "vcardArray": ["vcard", [["fn", {}, "text", "EXAMPLE-MNT"]]]},
                {"roles": ["registrant"], "vcardArray": ["vcard", [["fn", {}, "text", "Example LLC"]]],
                 "entities": [{"roles": ["abuse"], "vcardArray": ["vcard", [
                    ["fn", {}, "text", "Abuse"], ["email", {}, "text", "abuse@example.com"],
                    ["tel", {}, "uri", "tel:+1-555-0100"]]]}]}
            ]
        }));
        assert!(r.found);
        assert_eq!(r.holder.as_deref(), Some("Example LLC"));
        assert_eq!(r.abuse, ["abuse@example.com", "+1-555-0100"]);
        assert_eq!(r.range.as_deref(), Some("198.51.100.0 - 198.51.100.255"));
        assert_eq!(r.cidrs, ["198.51.100.0/24", "203.0.113.0/24"]);
    }

    #[test]
    fn an_apnic_network_is_named_by_its_description() {
        let r = read_number(&json!({
            "name": "EXNET", "country": "JP",
            "remarks": [
                {"title": "remarks", "description": ["see website"]},
                {"title": "description", "description": ["Example Internet", "Tokyo"]}
            ]
        }));
        assert_eq!(r.holder.as_deref(), Some("Example Internet"));
        assert_eq!(r.network.as_deref(), Some("EXNET"));
        assert_eq!(
            read_number(&json!({"name": "EXNET"})).holder.as_deref(),
            Some("EXNET")
        );
    }

    #[test]
    fn a_registry_answer_is_completed_by_the_registrar() {
        let registry = json!({
            "links": [
                {"rel": "self", "type": "application/rdap+json", "href": "https://registry.example.net/domain/x"},
                {"rel": "related", "type": "application/rdap+json", "href": "https://rdap.registrar.example.net/domain/x"}
            ],
            "status": ["client transfer prohibited"],
            "entities": [{"roles": ["registrar"], "vcardArray": ["vcard", [["fn", {}, "text", "Registrar Inc."]]]}],
            "events": [{"eventAction": "expiration", "eventDate": "2028-09-14T04:00:00Z"}],
            "nameservers": [{"ldhName": "NS1.EXAMPLE.COM"}]
        });
        assert_eq!(
            registrar_link(&registry, "registry.example.net").as_deref(),
            Some("https://rdap.registrar.example.net/domain/x")
        );
        let mut r = read_domain(&registry);
        assert_eq!(r.registrar.as_deref(), Some("Registrar Inc."));
        assert!(
            !r.holder_hidden,
            "the registry never listed a holder to hide"
        );
        r.fill_from(read_domain(&json!({
            "entities": [{"roles": ["registrant"], "vcardArray": ["vcard", [["org", {}, "text", "Example Inc."]]]}],
            "events": [{"eventAction": "expiration", "eventDate": "2028-09-13T07:00:00Z"}]
        })));
        assert_eq!(r.holder.as_deref(), Some("Example Inc."));
        assert_eq!(
            r.expires.as_deref(),
            Some("2028-09-14T04:00:00Z"),
            "the registry's date stands"
        );
        assert_eq!(r.name_servers, ["ns1.example.com"]);
    }

    #[test]
    fn a_redacted_holder_is_reported_as_hidden() {
        let r = read_domain(
            &json!({"entities": [{"roles": ["registrant"], "vcardArray": ["vcard", [
            ["fn", {}, "text", "REDACTED REGISTRANT"], ["org", {}, "text", "REDACTED FOR PRIVACY"]]]}]}),
        );
        assert_eq!(r.holder, None);
        assert!(r.holder_hidden);
    }

    #[test]
    fn links_into_the_local_network_are_not_followed() {
        for href in [
            "http://rdap.example.net/",
            "https://192.168.1.10/",
            "https://203.0.113.5/",
            "https://localhost/",
            "https://nas.local/",
            "https://[::1]/",
            "file:///c:/x",
        ] {
            let j = json!({"links": [{"rel": "related", "type": "application/rdap+json", "href": href}]});
            assert_eq!(registrar_link(&j, "r.example.net"), None, "{href}");
        }
    }

    #[test]
    fn reads_the_announcing_as() {
        let o = read_origin(
            &json!({"data": {"announced": true, "resource": "198.51.100.0/24",
            "asns": [{"asn": 64500, "holder": "EXAMPLE - Example LLC"}]}}),
        )
        .unwrap();
        assert_eq!(o.prefix.as_deref(), Some("198.51.100.0/24"));
        assert_eq!(o.asns[0].asn, 64500);
        assert!(read_origin(&json!({"data": {"announced": false}}))
            .unwrap()
            .asns
            .is_empty());
        assert!(read_origin(&json!({"data": {}})).is_none());
    }
}
