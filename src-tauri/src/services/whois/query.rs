//! Reading what the user typed: an IP address, an AS number or a domain name.
//!
//! Also decides what must never leave this PC. Private addresses and internal
//! names are answered locally, so looking one up tells no registry about it.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

use super::WhoisError;

/// Longest input worth reading (a pasted URL can be longer than a name).
const MAX_INPUT_LEN: usize = 2048;

/// How many labels of a long name are ever tried. `a.b.c.d.e.example.com` is
/// looked up from its last five labels down to two.
const MAX_LABELS: usize = 5;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Query {
    Ip(IpAddr),
    Asn(u32),
    /// ASCII (punycode) lower-case name with at least two labels.
    Domain(String),
}

/// Accepts what people actually paste: `8.8.8.8`, `8.8.8.0/24`, `AS15169`,
/// `example.com`, `https://www.example.com/path`, `abuse@example.com`.
pub fn parse(input: &str) -> Result<Query, WhoisError> {
    let s = input.trim();
    if s.is_empty() || s.len() > MAX_INPUT_LEN {
        return Err(WhoisError::InvalidQuery);
    }
    if let Some(asn) = parse_asn(s) {
        return Ok(Query::Asn(asn));
    }
    // The URL parser below would silently drop a line break inside a name.
    if s.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err(WhoisError::InvalidQuery);
    }

    let s = s.split_once("://").map_or(s, |(_, rest)| rest);
    let s = s.split(['/', '?', '#']).next().unwrap_or_default();
    let s = s.rsplit('@').next().unwrap_or_default();
    // `[2001:db8::1]:443`, then `host:443`; a bare IPv6 has several colons.
    let s = match s.strip_prefix('[') {
        Some(rest) => rest.split(']').next().unwrap_or_default(),
        None if s.matches(':').count() == 1 => s.split(':').next().unwrap_or_default(),
        None => s,
    };
    if let Ok(ip) = s.parse::<IpAddr>() {
        return Ok(Query::Ip(ip.to_canonical()));
    }

    // The URL parser gives the same punycode a browser would use. It also reads
    // `8.8.8` as an address, which is a typo here, not a query.
    let url = reqwest::Url::parse(&format!("http://{s}")).map_err(|_| WhoisError::InvalidQuery)?;
    let host = url.host_str().unwrap_or_default().trim_end_matches('.');
    if host.parse::<IpAddr>().is_ok()
        || !host.contains('.')
        || host.split('.').any(str::is_empty)
        || !crate::services::net_validation::is_valid_host_target(host)
    {
        return Err(WhoisError::InvalidQuery);
    }
    Ok(Query::Domain(host.to_string()))
}

/// `AS15169`, `as 15169` or a bare `15169`.
fn parse_asn(s: &str) -> Option<u32> {
    let digits = match s.get(..2) {
        Some(p) if p.eq_ignore_ascii_case("as") => s[2..].trim_start(),
        _ => s,
    };
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    digits.parse().ok()
}

/// Second-level labels under which country registries hand out names.
const SUFFIX_LABELS: [&str; 14] = [
    "ac", "co", "com", "edu", "go", "gob", "gov", "gv", "mil", "ne", "net", "or", "org", "sch",
];

/// The names to try, longest first. Registries only know the registered name,
/// so `www.example.co.jp` has to fall back to `example.co.jp`, but not on to
/// `co.jp`: that record is the registry's own and says nothing about the name.
pub fn domain_candidates(domain: &str) -> Vec<String> {
    let labels: Vec<&str> = domain.split('.').collect();
    let first = labels.len().saturating_sub(MAX_LABELS);
    let is_suffix = |rest: &[&str]| matches!(rest, [second, tld] if tld.len() == 2 && SUFFIX_LABELS.contains(second));
    (first..labels.len().saturating_sub(1))
        .filter(|&i| i == 0 || !is_suffix(&labels[i..]))
        .map(|i| labels[i..].join("."))
        .collect()
}

/// Why a query is answered here rather than by a registry. `None`: ask one.
pub fn special_use(query: &Query) -> Option<&'static str> {
    match query {
        Query::Ip(IpAddr::V4(ip)) => special_v4(*ip),
        Query::Ip(IpAddr::V6(ip)) => special_v6(*ip),
        Query::Asn(asn) => special_asn(*asn),
        Query::Domain(name) => special_domain(name),
    }
}

fn special_v4(ip: Ipv4Addr) -> Option<&'static str> {
    let [a, b, c, _] = ip.octets();
    if ip.is_private() {
        Some("private")
    } else if ip.is_loopback() {
        Some("loopback")
    } else if ip.is_link_local() {
        Some("linkLocal")
    } else if ip.is_documentation() {
        Some("documentation")
    } else if ip.is_multicast() {
        Some("multicast")
    } else if a == 100 && (64..128).contains(&b) {
        Some("shared")
    } else if a == 0
        || a >= 240
        || (a == 198 && (b == 18 || b == 19))
        || (a == 192 && b == 0 && c == 0)
    {
        Some("reserved")
    } else {
        None
    }
}

fn special_v6(ip: Ipv6Addr) -> Option<&'static str> {
    let s = ip.segments();
    if ip.is_loopback() {
        Some("loopback")
    } else if s[0] & 0xfe00 == 0xfc00 {
        Some("private")
    } else if s[0] & 0xffc0 == 0xfe80 {
        Some("linkLocal")
    } else if ip.is_multicast() {
        Some("multicast")
    } else if (s[0] == 0x2001 && s[1] == 0x0db8) || (s[0] == 0x3fff && s[1] < 0x1000) {
        Some("documentation")
    } else if s[0] & 0xe000 != 0x2000 {
        Some("reserved")
    } else {
        None
    }
}

fn special_asn(asn: u32) -> Option<&'static str> {
    match asn {
        64512..=65534 | 4_200_000_000..=4_294_967_294 => Some("private"),
        64496..=64511 | 65536..=65551 => Some("documentation"),
        0 | 23456 | 65535 | u32::MAX => Some("reserved"),
        _ => None,
    }
}

/// The address or block a reverse DNS name stands for, missing parts as zero.
/// Reading stops at a label that is no number (`0-25.1.168.192.in-addr.arpa`):
/// what stands before it already names the block.
fn reverse_address(name: &str) -> Option<IpAddr> {
    if let Some(rest) = name.strip_suffix(".in-addr.arpa") {
        let read: Vec<u8> = rest
            .rsplit('.')
            .take(4)
            .map_while(|l| l.parse().ok())
            .collect();
        let mut octets = [0u8; 4];
        octets[..read.len()].copy_from_slice(&read);
        return (!read.is_empty()).then(|| IpAddr::from(octets));
    }
    let read: Vec<u8> = name
        .strip_suffix(".ip6.arpa")?
        .rsplit('.')
        .take(32)
        .map_while(|l| u8::from_str_radix(l, 16).ok().filter(|n| *n < 16))
        .collect();
    let bits = read
        .iter()
        .enumerate()
        .fold(0u128, |bits, (i, n)| bits | u128::from(*n) << (124 - 4 * i));
    (!read.is_empty()).then(|| IpAddr::V6(Ipv6Addr::from_bits(bits)))
}

fn special_domain(name: &str) -> Option<&'static str> {
    if let Some(ip) = reverse_address(name) {
        return special_use(&Query::Ip(ip));
    }
    const LOCAL: [&str; 10] = [
        "local",
        "localhost",
        "localdomain",
        "internal",
        "lan",
        "home.arpa",
        "test",
        "example",
        "invalid",
        "onion",
    ];
    LOCAL
        .iter()
        .any(|s| name.strip_suffix(s).is_some_and(|rest| rest.ends_with('.')))
        .then_some("localName")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn domain(s: &str) -> Query {
        Query::Domain(s.to_string())
    }

    #[test]
    fn reads_addresses_in_the_forms_people_paste() {
        let v4 = Query::Ip("8.8.8.8".parse().unwrap());
        for s in [
            "8.8.8.8",
            " 8.8.8.8 ",
            "8.8.8.8/32",
            "8.8.8.8:53",
            "https://8.8.8.8/dns",
        ] {
            assert_eq!(parse(s).unwrap(), v4, "{s}");
        }
        let v6 = Query::Ip("2001:db8::1".parse().unwrap());
        for s in [
            "2001:db8::1",
            "2001:db8::1/64",
            "[2001:db8::1]:443",
            "http://[2001:db8::1]/",
        ] {
            assert_eq!(parse(s).unwrap(), v6, "{s}");
        }
        assert_eq!(parse("::ffff:8.8.8.8").unwrap(), v4);
    }

    #[test]
    fn reads_as_numbers() {
        for s in ["AS15169", "as15169", "AS 15169", "15169"] {
            assert_eq!(parse(s).unwrap(), Query::Asn(15169), "{s}");
        }
        assert!(parse("AS99999999999").is_err());
    }

    #[test]
    fn reads_names_urls_and_mail_addresses() {
        assert_eq!(parse("Example.COM.").unwrap(), domain("example.com"));
        assert_eq!(
            parse("https://www.example.com:8443/a?b#c").unwrap(),
            domain("www.example.com")
        );
        assert_eq!(parse("abuse@example.com").unwrap(), domain("example.com"));
        assert_eq!(parse("日本語.jp").unwrap(), domain("xn--wgv71a119e.jp"));
        // Starts with "as" but is a name.
        assert_eq!(parse("asahi.com").unwrap(), domain("asahi.com"));
    }

    #[test]
    fn refuses_what_is_not_a_query() {
        for s in [
            "",
            "  ",
            "example",
            "8.8.8",
            "a b.com",
            "a..com",
            "example.com\r\nx",
            "-T dn",
            "日",
        ] {
            assert!(parse(s).is_err(), "{s:?}");
        }
        assert!(parse(&"a".repeat(MAX_INPUT_LEN + 1)).is_err());
    }

    #[test]
    fn falls_back_from_the_full_name_to_the_registered_one() {
        assert_eq!(
            domain_candidates("www.example.co.jp"),
            ["www.example.co.jp", "example.co.jp"]
        );
        // Asked for by itself, a suffix is a fair question.
        assert_eq!(domain_candidates("co.jp"), ["co.jp"]);
        assert_eq!(domain_candidates("www.co.com"), ["www.co.com", "co.com"]);
        assert_eq!(domain_candidates("example.com"), ["example.com"]);
        let long = domain_candidates("a.b.c.d.e.f.example.com");
        assert_eq!(long.first().unwrap(), "d.e.f.example.com");
        assert_eq!(long.len(), 4);
    }

    #[test]
    fn answers_internal_targets_locally() {
        for (s, why) in [
            ("192.168.1.10", "private"),
            ("10.0.0.1", "private"),
            ("127.0.0.1", "loopback"),
            ("169.254.1.1", "linkLocal"),
            ("100.64.0.1", "shared"),
            ("192.0.2.1", "documentation"),
            ("224.0.0.1", "multicast"),
            ("0.0.0.0", "reserved"),
            ("255.255.255.255", "reserved"),
            ("::1", "loopback"),
            ("fd00::1", "private"),
            ("fe80::1", "linkLocal"),
            ("2001:db8::1", "documentation"),
            ("AS64512", "private"),
            ("AS65536", "documentation"),
            ("nas.local", "localName"),
            ("router.home.arpa", "localName"),
            ("10.1.168.192.in-addr.arpa", "private"),
            ("168.192.in-addr.arpa", "private"),
            ("0-25.1.168.192.in-addr.arpa", "private"),
            ("lb.10.in-addr.arpa", "private"),
            ("0.0.d.f.ip6.arpa", "private"),
        ] {
            assert_eq!(special_use(&parse(s).unwrap()), Some(why), "{s}");
        }
        for s in [
            "8.8.8.8",
            "100.128.0.1",
            "2001:4860:4860::8888",
            "AS15169",
            "example.com",
            "notlocal.com",
            "8.8.8.8.in-addr.arpa",
        ] {
            assert_eq!(special_use(&parse(s).unwrap()), None, "{s}");
        }
    }
}
