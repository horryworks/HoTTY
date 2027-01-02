// Exported for unit tests; also used internally below.
export const MAX_LOG_MESSAGE_LENGTH = 4096;

const SENSITIVE_KEYS = [
  'password',
  'passwd',
  'apikey',
  'api[_-]?key',
  'secret',
  'token',
  'client[_-]?secret',
  'private[_-]?key',
  'refresh[_-]?token',
  'access[_-]?token',
  // SNMP credentials. `auth[_-]?password` / `priv[_-]?password` need their own
  // entries because the pattern below anchors each key with \b, and there is no
  // word boundary inside `authPassword` — a bare `password` entry would not
  // match it.
  'community',
  'auth[_-]?password',
  'priv[_-]?password',
  // Private-key passphrases. Both spellings are needed for the same reason as
  // the SNMP pair above: the pattern anchors each key with \b, and there is no
  // word boundary inside `privateKeyPassphrase`, so a bare `passphrase` entry
  // would not match it. The Rust side already redacts `PASSPHRASE` in
  // `sensitive_env.rs`; this closes the matching gap on the TypeScript side.
  'private[_-]?key[_-]?passphrase',
  'passphrase',
  // Host Tree privileged-mode password (`enablePassword`); same \b reason.
  'enable[_-]?password',
];

// Names that carry a prefix of their own: environment variables and camelCase
// JSON (`DB_PASSWORD`, `GITHUB_TOKEN`, `dbPassword`). \b does not see the key
// inside them.
const PREFIXED_KEYS = [
  'password',
  'passwd',
  'passphrase',
  '_pass',
  '_pwd',
  'secret',
  'token',
  'api[_-]?key',
  'private[_-]?key',
  'secret[_-]?key',
  '(?:secret[_-]?)?access[_-]?key',
  'encryption[_-]?key',
  'account[_-]?key',
];
// Bounded, so a long run of `a-a-a-…` cannot make the search quadratic.
const NAME_PREFIX = String.raw`[\w-]{0,64}?`;

// A quoted value has two readings. In `"ab\"cd"` the backslash escapes the quote;
// in `"C:\dir\" token="x"` it does not. The text alone cannot say which, and
// picking one leaks under the other. So a rule finds only where a value STARTS,
// every reading is tried from there, and all they cover is masked. For the same
// reason a value never hides the start of the next one from the search.
interface Rule {
  /** Everything up to the value (flags: g). */
  head: RegExp;
  /** What the value can be, matched right after the head (flags: y). */
  values: readonly RegExp[];
}
type Span = [start: number, end: number];

const DQ_READINGS = [String.raw`"(?:\\.|[^"\\\n])*"`, String.raw`"[^"\n]*"`];
const SQ_READINGS = [String.raw`'(?:\\.|[^'\\\n])*'`, String.raw`'[^'\n]*'`];
const QUOTED_READINGS = [...DQ_READINGS, ...SQ_READINGS];

const KEYED_HEAD = new RegExp(
  // ["']?  — optional surrounding quote on the key (JSON style: "apiKey")
  // \b...\b  — exact key name with word boundaries (so `passwordless` doesn't match)
  // \s*[:=]\s*  — separator
  String.raw`["']?\b(?:${SENSITIVE_KEYS.join('|')}|${NAME_PREFIX}(?:${PREFIXED_KEYS.join('|')}))\b["']?\s*[:=]\s*`,
  'gi',
);
const KEYED_QUOTED = QUOTED_READINGS.map((q) => new RegExp(q, 'y'));
const KEYED_BARE = /[^\s,;})\]]+/y;
// Text glued to the closing quote belongs to the value (`"ab"cd`, shell `'a'\''b'`),
// up to anything that can start something else (`"ab"&user=…`, `"ab">log.txt`).
const KEYED_GLUE = /(?:\\.|"[^"\n]*"|'[^'\n]*'|[^\s,;})\]&|<>"'=:/\\])+/y;

const BEARER_RULE: Rule = { head: /\bBearer\s+/gi, values: [...KEYED_QUOTED, /["']?[A-Za-z0-9._\-+/=]+/y] };

// A password in a connection string, in each way it can be quoted: ODBC braces
// ("}}" is a literal brace), a doubled quote, a quote escaped inside a JSON string.
const CONNECTION_VALUES: readonly RegExp[] = [
  ...KEYED_QUOTED,
  /\{(?:\}\}|[^}\n]){0,1000}\}/y,
  /"(?:""|[^"\n])*"/y,
  /'(?:''|[^'\n])*'/y,
  /\\"(?:(?!\\")[^\n])*\\"/y,
  /[^;\s]+/y,
];

// Network-device configuration syntax is SPACE-separated, so none of it matches
// KEYED_VALUE_PATTERN's required `:`/`=`. That is the dominant secret shape in
// this app's content — a `show running-config` the AI asked for shipped
// `password 7 08701E1D` / `snmp-server community public RO` verbatim to the
// provider. An optional encoding digit (`password 7 …`, `secret 5 …`) sits
// between the keyword and the value on IOS-like platforms.
const DEVICE_CONFIG_KEYS = [
  'password',
  // FortiOS spells several secrets as one word: `set passwd ENC …`,
  // `set psksecret ENC …`, `set sso-password …`. `\b` cannot see `secret`
  // inside `psksecret`, so the word may carry a prefix (bounded: see NAME_PREFIX).
  '[\\w-]{0,64}passwd',
  '[\\w-]{0,64}secret',
  // Wi-Fi: `set passphrase ENC …`, `wpa-passphrase …`, `psk pass-phrase …`.
  '[\\w-]{0,64}pass-?phrase',
  // FortiOS SNMPv3: `set auth-pwd ENC …`, `set priv-pwd ENC …`.
  '[\\w-]{0,64}-pwd',
  // RADIUS change-of-authorization: `client 192.0.2.1 server-key 7 …`.
  'server-key',
  'key-octet-string',
  'private-key',
  'community',
  'key-string',
  'pre-shared-key',
  'shared-key',
  'authentication-key',
  'message-digest-key',
  'md5',
  // AAA / IKE phrases whose secret follows a bare `key` (IOS):
  //   tacacs-server key 7 …   radius-server key …   crypto isakmp key … address …
  'tacacs-server[ \\t]+key',
  'radius-server[ \\t]+key',
  'isakmp[ \\t]+key',
  // FortiOS TACACS+ / RADIUS / NTP keys: `set key ENC …`
  'set[ \\t]+key',
];

// Tokens that sit BETWEEN the keyword and the actual secret and must not be
// mistaken for it: a key id / encoding type digit (`password 7 …`, `secret 5 …`,
// `message-digest-key 1 …`), a cipher name (`… message-digest-key 1 md5 KEY`,
// `authentication-key sha256 KEY`, Huawei `password irreversible-cipher KEY`),
// an SNMP access mode that Huawei puts BEFORE the community string
// (`snmp-agent community read cipher KEY`), and FortiOS's `ENC` marker
// (`set password ENC <value>` — reversible for non-admin secrets,
// CVE-2019-6693). Several may stack, hence `*`. A privilege level can come
// first (`secret level 15 5 …`), and an encoding digit can follow the cipher
// (`md5 7 KEY`); one digit only, and only with the key still to come.
// Without them the pattern redacted the token and left the real key in the clear.
// `[ \t]` rather than `\s` throughout: a config keyword must never reach across a
// line break and redact the first token of the NEXT line.
const DEVICE_CONFIG_PREFIX = String.raw`(?:[ \t]+level[ \t]+\d+)?(?:[ \t]+\d+)?(?:[ \t]+(?:md5|sha(?:1|256|384|512)?|hmac-[^\s:=]+|(?:[\w-]+-)?cipher|encrypted|enc|simple|clear|plain|text|hash|read|write|ro|rw)(?:[ \t]+\d(?=[ \t]+[^\s:=]))?)*`;

// A token of a command line or config: all of it up to the next space.
const TOKEN_READINGS = [...QUOTED_READINGS.map((q) => String.raw`${q}\S*`), String.raw`\S+`].map((v) => new RegExp(v, 'y'));

const DEVICE_CONFIG_HEAD = new RegExp(
  // (keyword)(id / cipher prefix)(whitespace), with a value after it.
  // The value may not start with `:`/`=` — that shape is the keyed rule's job.
  String.raw`\b(${DEVICE_CONFIG_KEYS.join('|')})\b(${DEVICE_CONFIG_PREFIX})[ \t]+(?=[^\s:=])`,
  'gi',
);

// Shapes whose secret is not the first word after one fixed keyword. 
const shape = (head: string, flags = 'gi', values: readonly RegExp[] = TOKEN_READINGS): Rule => ({
  head: new RegExp(head, flags),
  values,
});
const POSITIONED_SECRETS: readonly Rule[] = [
  // IOS `tacacs server` / `radius server` blocks: a line of its own, ` key 7 …`
  // or ` key …`. `key chain X` and a key chain's `key 1` name no secret.
  shape(String.raw`^[ \t]*key[ \t]+\d[ \t]+`, 'gm'),
  { head: /^[ \t]+key[ \t]+(?!chain\b|\d+[ \t\r]*$)/gm, values: [/\S+(?=[ \t\r]*$)/my] },
  shape(String.raw`^[ \t]*(?:server-private|(?:radius|tacacs)-server)[ \t][^\n]*?[ \t]key[ \t]+(?:\d[ \t]+)?`, 'gim'),
  // `pre-shared-key address 192.0.2.1 255.255.255.0 key …`, `pre-shared-key local …`,
  // Junos `pre-shared-key ascii-text "…"`.
  shape(
    String.raw`\bpre-shared-key[ \t]+(?:(?:address|hostname)[ \t][^\n]*?[ \t]key|local|remote|ascii-text|hexadecimal)[ \t]+(?:(?:ascii-text|hexadecimal|hex|\d)[ \t]+)*`,
  ),
  // `snmp-server user u g v3 auth sha … priv aes 128 …`
  shape(String.raw`\bauth[ \t]+(?:md5|sha)[-\d]*[ \t]+(?:\d{3}[ \t]+)?(?!priv\b)`),
  shape(String.raw`\bpriv[ \t]+(?:3?des|des56|aes)[-\d]*[ \t]+(?:\d{3}[ \t]+)?`),
  shape(String.raw`\bpriv[ \t]+(?=0x)`),
  // `snmp-server host 192.0.2.1 [traps] [version 2c] COMMUNITY`
  shape(
    String.raw`\bsnmp-server[ \t]+host[ \t]+\S+[ \t]+(?:vrf[ \t]+\S+[ \t]+)?(?:(?:traps|informs)[ \t]+)?(?:version[ \t]+(?:1|2c|3[ \t]+(?:auth|noauth|priv))[ \t]+)?(?!vrf\b|use-vrf\b|traps\b|informs\b|version\b|community\b|source-interface\b|udp-port\b|\d+\.\d+\.)`,
  ),
  // Wi-Fi and first-hop redundancy.
  shape(String.raw`\b(?:wpa-psk|set-key)[ \t]+(?:(?:ascii|hex)[ \t]+)?(?:\d[ \t]+)?`),
  shape(String.raw`\b(?:standby|vrrp|glbp)[ \t]+(?:\d+[ \t]+)?authentication[ \t]+(?:text[ \t]+)?(?!md5\b)`),
  shape(String.raw`\bip[ \t]+nhrp[ \t]+authentication[ \t]+`),
  // Huawei: `usm-user v3 u authentication-mode sha cipher …`, `ospf
  // authentication-mode simple cipher …`, `privacy-mode aes128 cipher …`.
  shape(
    String.raw`\bauthentication-mode[ \t]+(?:simple|md5|sha[-\d]*|hmac-\S+)[ \t]+(?:\d{1,3}[ \t]+)?(?:(?:cipher|plain|simple)[ \t]+)?(?!privacy-mode\b)`,
  ),
  shape(String.raw`\bprivacy-mode[ \t]+(?:3?des|aes)[-\d]*[ \t]+(?:(?:cipher|plain|simple)[ \t]+)?`),
  shape(String.raw`\bkey-id[ \t]+\d+[ \t]+key[ \t]+(?:(?:hex|ascii)[ \t]+)?(?:\d[ \t]+)?`),
  // Command lines and HTTP.
  shape(String.raw`(?:^|[ \t])--?[\w-]{0,64}?(?:token|api-?key|access-?key|secret-?key|pass|pwd)[ \t]+(?!-)`, 'gim'),
  shape(String.raw`\bsnmp[a-z]{2,12}\b[^\n]{0,500}?[ \t]-c[ \t]*`, 'g'),
  shape(String.raw`\bsnmp[a-z]{2,12}\b[^\n]{0,500}?[ \t]-A[ \t]*`, 'g'),
  shape(String.raw`\bsnmp[a-z]{2,12}\b[^\n]{0,500}?[ \t]-X[ \t]*`, 'g'),
  shape(String.raw`\b(?:mysql|mariadb)[a-z-]{0,12}[ \t][^\n]{0,500}?(?<=[ \t])-p(?=\S)`, 'g'),
  shape(String.raw`\bredis-cli\b[^\n]{0,500}?[ \t]-a[ \t]+`, 'g'),
  { head: /\becho[ \t]+(?=[^\n]{0,300}\|[ \t]*sudo[ \t][^\n]{0,60}?-S\b)/g, values: [/[^\n|]+/y] },
  shape(String.raw`\bnet[ \t]+use[ \t]+(?:\S+:[ \t]+)?\\\\\S+[ \t]+(?![/*])`),
  // Once per line, to the line's end: a cookie value may be quoted, sit inside a
  // JSON string or be followed by a second header, and no one end fits them all.
  { head: /^[^\n]*?\bCookies?2?["']?[ \t]*(?::|=(?!=))[ \t]*/gim, values: [/[^\r\n]+/y] },
  // HAR files: a header as a name/value pair, and the parsed list beside it.
  { head: /["']name["']\s*:\s*["'](?:Set-)?Cookie["']\s*,\s*["']value["']\s*:\s*/gi, values: KEYED_QUOTED },
  { head: /["']cookies["']\s*:\s*\[/gi, values: [/[^\]]{1,20000}/y] },
  // curl's own cookie option, also on a continuation line of its own.
  shape(
    String.raw`(?:(?<=\bcurl\b[^\n]{0,500}?)[ \t](?:-b[ \t]*|-[A-Za-z]{1,8}b[ \t]+|--cookie(?:[ \t]+|=))|^[ \t>]*(?:-b|--cookie)[ \t]+(?=["']))`,
    'gm',
  ),
  { head: /[?&](?:sig|X-Amz-Signature)=/gi, values: [/[^?&\s"']+/y] },
  { head: /;[ \t]*(?:pwd|password)[ \t]*=[ \t]*/gi, values: CONNECTION_VALUES },
  // First in the string. Only with another `;key=` after it: a shell's own
  // `PWD=/path` is no password.
  { head: /(?<![\w;-])(?:pwd|password)[ \t]*=[ \t]*(?=[^\n]{0,500}?;[ \t]*[a-z][\w ]{0,40}=)/gi, values: CONNECTION_VALUES },
  shape(String.raw`\bsshpass[ \t]+-p[ \t]*`),
  shape(String.raw`\bcurl\b[^\n]{0,500}?[ \t](?:-u|--user)[ \t]*["']?[^\s:"']+:`, 'gi', [/[^\s"']+/y]),
  shape(String.raw`\bAuthorization["']?[ \t]*[:=][ \t]*["']?(?:Basic|Digest|Token|ApiKey)[ \t]+`, 'gi', [/[^\s"']+/y]),
  { head: /\b[a-z][a-z0-9+.-]{0,20}:\/\/[^\s/:@]{0,256}:/gi, values: [/[^\s/]{1,256}(?=@)/y] },
];

// Secrets that give themselves away by their own format, whatever stands before
// them: access tokens with an issuer's prefix, JWTs, password hashes in crypt
// form (`$6$…`, IOS `$9$…`, Junos `$9$…`) and Huawei's `%^%#…%^%#`.
// `sk-ssh-…` / `sk-ecdsa-…` are SSH key types, not tokens.
const SELF_EVIDENT = [
  /(?<![\w-])(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_\w{50,}|glpat-[\w-]{20,}|sk-(?!ssh-|ecdsa-)[\w-]{20,}|xox[abeposr]-[\w-]{10,}|AIza[\w-]{35}|npm_[A-Za-z0-9]{36}|nbt_[A-Za-z0-9]{8,}(?:\.\w+)?|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]*)/g,
  /\$(?:[156789y]|14|gy|2[abxy]|h|1a|argon2\w{1,2}|pbkdf2[\w-]{0,10})\$[^\s"',;:]{8,}/g,
  /%([\^@$])%([#@$])\S{8,256}?%\1%\2/g,
];

// Words that follow `pre-shared-key` in a line whose secret a rule above
// has found. Masking them too would only hide the peer.
const QUALIFIERS = new Set(['address', 'hostname', 'local', 'remote', 'ascii-text', 'hexadecimal']);

// `password`/`secret` also occur in ordinary prose ("the password is wrong",
// "enter your password to continue"), where the next word is not a credential.
// Redacting those costs the model real context for no security gain, so a short
// stop-word guard skips them. Anything not on this list is still redacted — the
// guard only shrinks over-redaction, it never lets a credential-shaped token by.
const PROSE_FOLLOWERS = new Set([
  'is', 'was', 'are', 'were', 'be', 'been', 'has', 'have', 'had',
  'will', 'would', 'must', 'should', 'can', 'cannot', 'could', 'may',
  'to', 'for', 'the', 'a', 'an', 'and', 'or', 'not', 'of', 'in', 'on',
  'expired', 'incorrect', 'invalid', 'required', 'changed', 'accepted',
  'authentication', 'prompt', 'field', 'again', 'here',
]);

// PEM bodies (private keys pasted into or printed by a session) are multi-line
// and carry no key/value separator at all, so both patterns above miss them.
const PEM_BLOCK_PATTERN =
  /(-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----)[\s\S]*?(-----END [A-Z0-9 ]*PRIVATE KEY-----)/g;

// A key cut by the edge of what is handed over — `read_screen` with a few
// lines, `read_new_output`, a watch-buffer window — has only one of its two
// markers, so the block pattern above misses it and the body goes out in the
// clear. These take the base64 lines next to a lone marker.
const PEM_HEAD_ONLY_PATTERN = /(-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----)(?:\r?\n[A-Za-z0-9+/=]+)+/g;
// The tail-only case is a walk, not a regex: a lookahead for END after a run of
// base64 lines backtracks line by line when no END follows, which is quadratic
// on ordinary output made of such lines (`seq 1 100000`, a hex dump).
const PEM_END_LINE = /^-----END [A-Z0-9 ]*PRIVATE KEY-----/;
const BASE64_LINE = /^[A-Za-z0-9+/=]+\r?$/;

const REDACTED = '<redacted>';

/** Matches a sticky pattern at `at` and returns where the match ends. */
function endOf(pattern: RegExp, text: string, at: number): number | undefined {
  pattern.lastIndex = at;
  return pattern.test(text) ? pattern.lastIndex : undefined;
}

function collectRule({ head, values }: Rule, text: string, spans: Span[]): void {
  for (const m of text.matchAll(head)) {
    const start = m.index + m[0].length;
    for (const value of values) {
      const end = endOf(value, text, start);
      if (end !== undefined) spans.push([start, end]);
    }
  }
}

function collectKeyed(text: string, spans: Span[]): void {
  let bareEnd = 0;
  for (const m of text.matchAll(KEYED_HEAD)) {
    const start = m.index + m[0].length;
    const ends = KEYED_QUOTED.map((r) => endOf(r, text, start)).filter((e) => e !== undefined);
    // The quotes stay, so JSON still reads as JSON.
    for (const end of ends) spans.push([start + 1, end - 1]);
    if (ends.length > 0) {
      // Only after the longest reading: a shorter one ends inside the value, and
      // from there the glue would run through the rest of a JSON line.
      const last = Math.max(...ends);
      const glued = endOf(KEYED_GLUE, text, last);
      if (glued !== undefined) spans.push([last, glued]);
      continue;
    }
    const bare = /["']/.test(text[start] ?? '') ? start + 1 : start;
    // Inside the last bare value: already covered, and scanning it again for
    // every key would be quadratic on `password=password=…`.
    if (bare < bareEnd) continue;
    const end = endOf(KEYED_BARE, text, bare);
    if (end === undefined) continue;
    spans.push([bare, end]);
    bareEnd = end;
  }
}

function collectDevice(text: string, positioned: readonly Span[], spans: Span[]): void {
  for (const m of text.matchAll(DEVICE_CONFIG_HEAD)) {
    const start = m.index + m[0].length;
    const ends = TOKEN_READINGS.map((r) => endOf(r, text, start) ?? start);
    const value = text.slice(start, Math.max(...ends)).toLowerCase();
    if (QUALIFIERS.has(value)) {
      const newline = text.indexOf('\n', start);
      const lineEnd = newline < 0 ? text.length : newline;
      if (positioned.some(([s]) => s > start && s < lineEnd)) continue;
    }
    // An explicit id / cipher (`password 7 …`, `… 1 md5 …`) is device syntax,
    // never prose, so the stop-word guard only applies to the bare form.
    if (!m[2] && PROSE_FOLLOWERS.has(value)) continue;
    spans.push([start, Math.max(...ends)]);
  }
}

/**
 * Key bodies, found in the original text: another rule's value can run over the
 * BEGIN marker (`Cookie: … -----BEGIN`) or mask a part of the last body line, and
 * after masking nothing is left to find the body by.
 */
function collectPem(text: string, spans: Span[]): void {
  for (const m of text.matchAll(PEM_BLOCK_PATTERN)) {
    spans.push([m.index + m[1].length, m.index + m[0].length - m[2].length]);
  }
  for (const m of text.matchAll(PEM_HEAD_ONLY_PATTERN)) {
    const body = m.index + m[1].length;
    // The line break stays, so the mask stands on a line of its own.
    spans.push([text.indexOf('\n', body) + 1, m.index + m[0].length]);
  }
  // The run of base64 lines just above each END marker.
  if (!text.includes('-----END ')) return;
  let runStart = -1;
  let at = 0;
  for (const line of text.split('\n')) {
    if (BASE64_LINE.test(line)) {
      if (runStart < 0) runStart = at;
    } else {
      if (runStart >= 0 && PEM_END_LINE.test(line)) spans.push([runStart, at - 1]);
      runStart = -1;
    }
    at += line.length + 1;
  }
}

/** Replaces every span, joining those that overlap or touch. */
function maskSpans(text: string, spans: Span[]): string {
  spans.sort((a, b) => a[0] - b[0]);
  let out = '';
  let kept = 0;
  for (let i = 0; i < spans.length; ) {
    const start = spans[i][0];
    let end = spans[i][1];
    for (i++; i < spans.length && spans[i][0] <= end; i++) end = Math.max(end, spans[i][1]);
    out += text.slice(kept, start) + REDACTED;
    kept = end;
  }
  return out + text.slice(kept);
}

/**
 * Replace secret-looking values (password/api-key/token/… assignments and
 * `Bearer …` headers) with `<redacted>`, WITHOUT truncating. Use this on
 * everything an AI app reads over MCP (screens, new output, logs), so secrets in
 * scrollback aren't shipped verbatim. Truncation is deliberately omitted — the AI needs the full context.
 */
export function redactSecrets(message: string): string {
  // Every rule reads the original text: one rule's mask must not hide the start
  // of a value from another.
  const positioned: Span[] = [];
  for (const rule of POSITIONED_SECRETS) collectRule(rule, message, positioned);
  const spans = [...positioned];
  for (const pattern of SELF_EVIDENT) {
    for (const m of message.matchAll(pattern)) spans.push([m.index, m.index + m[0].length]);
  }
  collectKeyed(message, spans);
  collectRule(BEARER_RULE, message, spans);
  collectDevice(message, positioned, spans);
  collectPem(message, spans);
  // The replace puts the mask of a whole block on a line of its own.
  return maskSpans(message, spans).replace(PEM_BLOCK_PATTERN, (_m, begin: string, end: string) => `${begin}\n${REDACTED}\n${end}`);
}

export function redactSensitive(message: string): string {
  let result = redactSecrets(message);
  if (result.length > MAX_LOG_MESSAGE_LENGTH) {
    result = `${result.slice(0, MAX_LOG_MESSAGE_LENGTH)}...<truncated>`;
  }
  return result;
}
