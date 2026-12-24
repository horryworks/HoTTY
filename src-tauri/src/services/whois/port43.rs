//! Classic WHOIS (RFC 3912, TCP port 43), for the domains RDAP does not cover:
//! `.jp`, `.io`, `.de` and other country domains.
//!
//! There is no common reply format. JPRS (`.jp`) and the ICANN layout many
//! registries share are read into fields; anything else is shown as it came.

use std::net::SocketAddr;
use std::time::Duration;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

use super::query::{special_use, Query};
use super::{disclosed, push_unique, WhoisError, WhoisReport};

const TIMEOUT: Duration = Duration::from_secs(10);
/// A WHOIS reply is a few KB; a server that keeps sending is cut off here.
const MAX_REPLY: u64 = 256 * 1024;

const IANA: &str = "whois.iana.org";
const JPRS: &str = "whois.jprs.jp";

/// The WHOIS server of a top-level domain, as IANA lists it. `None`: the
/// domain does not exist or its registry runs no WHOIS.
pub async fn server_for_tld(tld: &str) -> Result<Option<String>, WhoisError> {
    if tld == "jp" {
        return Ok(Some(JPRS.to_string()));
    }
    Ok(referral(&ask(IANA, tld).await?))
}

fn referral(reply: &str) -> Option<String> {
    reply
        .lines()
        .find_map(|l| l.strip_prefix("whois:"))
        .map(|v| v.trim().to_ascii_lowercase())
        .filter(|h| h.contains('.') && crate::services::net_validation::is_valid_host_target(h))
}

/// Ask `server` about `domain` and read the answer.
pub async fn lookup(server: &str, domain: &str) -> Result<WhoisReport, WhoisError> {
    let is_jprs = server == JPRS;
    // `/e` asks JPRS for English, which is plain ASCII rather than ISO-2022-JP.
    let line = if is_jprs {
        format!("{domain}/e")
    } else {
        domain.to_string()
    };
    let text = ask(server, &line).await?;
    let mut report = if is_jprs {
        parse_jprs(&text)
    } else {
        parse_common(&text, domain)
    };
    report.query = domain.to_string();
    report.source = Some(server.to_string());
    report.add_raw(server, text);
    Ok(report)
}

async fn ask(server: &str, line: &str) -> Result<String, WhoisError> {
    let fail = || WhoisError::Port43(server.to_string());
    tokio::time::timeout(TIMEOUT, exchange(server, line))
        .await
        .map_err(|_| fail())?
        .map_err(|e| {
            log::debug!("[whois] {server}: {e}");
            fail()
        })
}

async fn exchange(server: &str, line: &str) -> std::io::Result<String> {
    // The name came over an unauthenticated connection, so it must not be able
    // to point this PC at something inside the user's own network.
    let addrs: Vec<SocketAddr> = tokio::net::lookup_host((server, 43))
        .await?
        .filter(|a| special_use(&Query::Ip(a.ip().to_canonical())).is_none())
        .collect();
    if addrs.is_empty() {
        return Err(std::io::Error::other("no public address"));
    }
    let mut stream = TcpStream::connect(addrs.as_slice()).await?;
    stream.write_all(format!("{line}\r\n").as_bytes()).await?;
    let mut buf = Vec::new();
    stream.take(MAX_REPLY).read_to_end(&mut buf).await?;
    if buf.is_empty() {
        return Err(std::io::Error::other("empty reply"));
    }
    Ok(clean(&buf))
}

/// Text safe to show: UTF-8 or else Latin-1, without control characters.
fn clean(bytes: &[u8]) -> String {
    let text = match std::str::from_utf8(bytes) {
        Ok(s) => s.to_string(),
        Err(_) => encoding_rs::mem::decode_latin1(bytes).into_owned(),
    };
    text.chars()
        .filter(|c| *c == '\n' || *c == '\t' || !c.is_control())
        .collect()
}

/// JPRS: `[Label]   value`, some with a letter in front (`a. [Domain Name]`).
fn parse_jprs(text: &str) -> WhoisReport {
    let mut r = WhoisReport::default();
    let mut known = false;
    for line in text.lines() {
        let line = match line.as_bytes() {
            [c, b'.', b' ', ..] if c.is_ascii_lowercase() => &line[3..],
            _ => line,
        };
        let Some((label, value)) = line.strip_prefix('[').and_then(|l| l.split_once(']')) else {
            continue;
        };
        let value = value.trim();
        if value.is_empty() {
            continue;
        }
        match label {
            "Domain Name" => known = true,
            "Registrant" | "Organization" => r.holder = disclosed(value),
            "Name Server" => push_unique(&mut r.name_servers, value),
            "Created on" | "Registered Date" => r.created = Some(value.to_string()),
            "Expires on" => r.expires = Some(value.to_string()),
            "Last Updated" | "Last Update" => r.updated = Some(value.to_string()),
            "Status" | "Lock Status" => push_unique(&mut r.states, value),
            // `Connected (2027/03/31)`: organisational .jp names put the expiry here.
            "State" => {
                let (state, rest) = value.split_once('(').unwrap_or((value, ""));
                push_unique(&mut r.states, state.trim());
                if let Some(date) = rest.strip_suffix(')') {
                    r.expires = Some(date.to_string());
                }
            }
            "Email" => push_unique(&mut r.contacts, value),
            _ => {}
        }
    }
    r.found = known;
    r
}

/// The `Key: value` layout ICANN prescribes, which many country registries use.
fn parse_common(text: &str, asked: &str) -> WhoisReport {
    let mut r = WhoisReport::default();
    let mut known = false;
    let mut hidden = false;
    for line in text.lines() {
        let Some((key, value)) = line.split_once(':') else {
            continue;
        };
        let value = value.trim();
        if value.is_empty() {
            continue;
        }
        let mut hit = true;
        match key.trim().to_ascii_lowercase().as_str() {
            "registrar" => r.registrar = Some(value.to_string()),
            "registrant organization" => {
                r.holder = disclosed(value).or(r.holder.take());
                hidden |= disclosed(value).is_none();
            }
            "registrant name" => {
                r.holder = r.holder.take().or_else(|| disclosed(value));
                hidden |= disclosed(value).is_none();
            }
            "registrant country" => r.country = disclosed(value),
            "registrar abuse contact email" | "registrar abuse contact phone" => {
                push_unique(&mut r.abuse, value)
            }
            "creation date" => r.created = Some(value.to_string()),
            "registry expiry date" | "registrar registration expiration date" => {
                r.expires = Some(value.to_string())
            }
            "updated date" => r.updated = Some(value.to_string()),
            "name server" => push_unique(&mut r.name_servers, &value.to_ascii_lowercase()),
            // `.pe` words a missing name as a status.
            "domain status" if is_miss(value) => hit = false,
            // `clientTransferProhibited https://icann.org/epp#…`
            "domain status" => push_unique(
                &mut r.states,
                value.split_whitespace().next().unwrap_or(value),
            ),
            _ => hit = false,
        }
        known |= hit;
    }
    r.holder_hidden = hidden && r.holder.is_none();
    // Only a reply with nothing readable in it can mean "no such domain".
    r.found = known || !says_not_found(text);
    r.unsure = r.found && !known && !names(text, asked);
    r
}

/// Whether a reply in an unknown layout is a record of `asked`, going by its
/// `Domain:` line. `.be` echoes the name of a query it refuses.
fn names(text: &str, asked: &str) -> bool {
    let mut named = false;
    for line in text.lines() {
        let Some((key, value)) = line.split_once(':') else {
            continue;
        };
        let key = key.trim().to_ascii_lowercase();
        let value = value.trim().to_ascii_lowercase();
        if key.starts_with("domain") {
            named |= value.split_whitespace().next() == Some(asked);
        } else if key.ends_with("status") && (value == "not allowed" || value == "invalid") {
            return false;
        }
    }
    named
}

/// Whether a line says there is no such name.
fn is_miss(line: &str) -> bool {
    const SIGNS: [&str; 15] = [
        "no match",
        "not found",
        "no data found",
        "no entries found",
        "no object found",
        "nothing found",
        "no such domain",
        "does not exist",
        "status: free",
        "status: available",
        "not registered",
        "not been registered",
        "no data was found",
        "available for registration",
        "no se encuentra registrado",
    ];
    // `.mx` writes `Object_Not_Found`.
    let line = line.replace('_', " ").to_ascii_lowercase();
    let line = line.split_whitespace().collect::<Vec<_>>().join(" ");
    SIGNS.iter().any(|s| line.contains(s))
}

fn says_not_found(text: &str) -> bool {
    let comment = |l: &&str| l.starts_with(['%', '#']);
    // Terms of use sit in comments and do not count, unless the reply is
    // nothing but comments: `.at` answers `% nothing found`.
    let only_comments = text
        .lines()
        .filter(|l| !l.trim().is_empty())
        .all(|l| comment(&l));
    text.lines()
        .filter(|l| only_comments || !comment(l))
        .any(is_miss)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_general_jp_name() {
        let r = parse_jprs(
            "[ JPRS database provides information on network administration. ]\n\
             Domain Information:\n\
             [Domain Name]                   EXAMPLE.JP\n\n\
             [Registrant]                    Example Co.,Ltd.\n\n\
             [Name Server]                   ns1.example.jp\n\
             [Name Server]                   ns2.example.jp\n\
             [Created on]                    2001/02/02\n\
             [Expires on]                    2027/02/28\n\
             [Status]                        Active\n\
             [Lock Status]                   AgentChangeLocked\n\
             [Last Updated]                  2026/03/01 01:05:03 (JST)\n\n\
             Contact Information:\n\
             [Email]                         admin@example.jp\n\
             [Web Page]                       \n",
        );
        assert!(r.found);
        assert_eq!(r.holder.as_deref(), Some("Example Co.,Ltd."));
        assert_eq!(r.name_servers, ["ns1.example.jp", "ns2.example.jp"]);
        assert_eq!(r.expires.as_deref(), Some("2027/02/28"));
        assert_eq!(r.states, ["Active", "AgentChangeLocked"]);
        assert_eq!(r.contacts, ["admin@example.jp"]);
        assert!(
            r.abuse.is_empty(),
            "JPRS names no abuse desk; a contact is not one"
        );
    }

    #[test]
    fn reads_an_organisational_jp_name() {
        let r = parse_jprs(
            "a. [Domain Name]                EXAMPLE.CO.JP\n\
             g. [Organization]               Example K.K.\n\
             l. [Organization Type]          Corporation\n\
             p. [Name Server]                ns1.example.com\n\
             [State]                         Connected (2027/03/31)\n\
             [Registered Date]               2001/03/22\n",
        );
        assert!(r.found);
        assert_eq!(r.holder.as_deref(), Some("Example K.K."));
        assert_eq!(r.expires.as_deref(), Some("2027/03/31"));
        assert_eq!(r.states, ["Connected"]);
        assert_eq!(r.created.as_deref(), Some("2001/03/22"));
    }

    #[test]
    fn a_missing_jp_name_is_not_found() {
        assert!(!parse_jprs("[ JPRS database ]\nNo match!!\n").found);
    }

    #[test]
    fn reads_the_common_layout_and_skips_redacted_values() {
        let r = parse_common(
            "Domain Name: example.io\r\n\
             Updated Date: 2026-08-12T09:08:04Z\n\
             Creation Date: 2013-03-08T19:12:48Z\n\
             Registry Expiry Date: 2027-03-08T19:12:48Z\n\
             Registrar: Example Registrar Inc.\n\
             Registrar Abuse Contact Email: abuse@example.net\n\
             Registrar Abuse Contact Phone: +1.5555550100\n\
             Domain Status: clientDeleteProhibited https://icann.org/epp#clientDeleteProhibited\n\
             Registrant Name: REDACTED\n\
             Registrant Organization: Example, Inc.\n\
             Registrant Country: US\n\
             Name Server: NS1.example.net\n",
            "example.io",
        );
        assert!(!r.unsure);
        assert!(r.found);
        assert_eq!(r.holder.as_deref(), Some("Example, Inc."));
        assert!(!r.holder_hidden);
        assert_eq!(r.abuse, ["abuse@example.net", "+1.5555550100"]);
        assert_eq!(r.states, ["clientDeleteProhibited"]);
        assert_eq!(r.name_servers, ["ns1.example.net"]);

        let hidden = parse_common(
            "Registrar: X\nRegistrant Name: REDACTED FOR PRIVACY\n",
            "example.io",
        );
        assert_eq!(hidden.holder, None);
        assert!(hidden.holder_hidden);
    }

    #[test]
    fn tells_a_missing_name_from_an_unknown_layout() {
        for miss in [
            "Domain: nosuch.de\nStatus: free\n",
            "Domain not found.\n",
            // The whole answer is a comment.
            "% Restricted rights.\n%\n\n% nothing found\n",
            "%ERROR:101: no entries found\n",
            "Domain Name: nosuch.de\nDomain Status: No Object Found\n",
            "No_Se_Encontro_El_Objeto/Object_Not_Found\n",
            ">>> Domain nosuch.de is available for registration\n",
        ] {
            assert!(!parse_common(miss, "nosuch.de").found, "{miss:?}");
        }
        let r = parse_common("Domain: example.de\nStatus: connect\n", "example.de");
        assert!(r.found && !r.unsure);
        // Terms of use above the answer do not count.
        let r = parse_common(
            "% rights not found here\ndomain:  EXAMPLE.AT\n",
            "example.at",
        );
        assert!(r.found && !r.unsure);
    }

    #[test]
    fn a_complaint_about_the_query_is_not_a_record() {
        for complaint in [
            "Malformed request.\n>>> Last update of WHOIS database: 2026-12-24T00:00:00Z <<<\n",
            "Domain:\twww.example.be\nStatus:\tNOT ALLOWED\n",
            "DOMAIN NAME: www.example.be (www.example.be)\nregistration status: invalid\n",
            // The record of the parent, answered for the longer name.
            "Domain: example.be\nStatus: connect\n",
        ] {
            assert!(
                parse_common(complaint, "www.example.be").unsure,
                "{complaint:?}"
            );
        }
    }

    #[test]
    fn takes_only_a_plain_host_name_as_a_referral() {
        assert_eq!(
            referral("domain: IO\nwhois:        whois.nic.io\n").as_deref(),
            Some("whois.nic.io")
        );
        for bad in [
            "domain: XX\n",
            "whois:\n",
            "whois: a b.example\n",
            "whois: localhost\n",
            "whois: http://x.example/\n",
        ] {
            assert_eq!(referral(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn shown_text_has_no_control_characters() {
        assert_eq!(clean(b"a\r\n\x1b[31mb\tc\xe9\0"), "a\n[31mb\tcé");
    }
}
