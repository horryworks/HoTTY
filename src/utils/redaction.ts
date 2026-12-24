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

// What sits inside quotes. The escape-aware form comes first, so `"ab\"cd"` is
// one value; the plain form still covers `"C:\dir\"`, where `\` escapes nothing.
const DQ_BODY = String.raw`(?:(?:\\.|[^"\\\n])*|[^"\n]*)`;
const SQ_BODY = String.raw`(?:(?:\\.|[^'\\\n])*|[^'\n]*)`;
// A quoted token of a command line or config, with anything glued to it.
const DQ_TOKEN = `"${DQ_BODY}"\\S*`;
const SQ_TOKEN = `'${SQ_BODY}'\\S*`;

const KEYED_VALUE_PATTERN = new RegExp(
  // ["']?  — optional surrounding quote on the key (JSON style: "apiKey")
  // \b...\b  — exact key name with word boundaries (so `passwordless` doesn't match)
  // \s*[:=]\s*  — separator
  // value: quoted or bare
  String.raw`(["']?\b(?:${SENSITIVE_KEYS.join('|')}|${NAME_PREFIX}(?:${PREFIXED_KEYS.join('|')}))\b["']?\s*[:=]\s*)(?:"(${DQ_BODY})"|'(${SQ_BODY})'|([^\s,;}\)\]]+))`,
  'gi',
);

const BEARER_HEADER_PATTERN = /\b(Bearer\s+)([A-Za-z0-9._\-+/=]+)/gi;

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
// CVE-2019-6693). Several may stack, hence `*`.
// Without them the pattern redacted the token and left the real key in the clear.
// `[ \t]` rather than `\s` throughout: a config keyword must never reach across a
// line break and redact the first token of the NEXT line.
const DEVICE_CONFIG_PREFIX = String.raw`(?:[ \t]+\d+)?(?:[ \t]+(?:md5|sha(?:1|256|384|512)?|hmac-[^\s:=]+|(?:[\w-]+-)?cipher|encrypted|enc|simple|clear|plain|text|read|write|ro|rw))*`;

const DEVICE_CONFIG_PATTERN = new RegExp(
  // (keyword)(id / cipher prefix)(whitespace) → then the value token.
  // The value may not start with `:`/`=` — that shape is the keyed rule's job and
  // has already been redacted by the time this runs.
  String.raw`\b(${DEVICE_CONFIG_KEYS.join('|')})\b(${DEVICE_CONFIG_PREFIX})[ \t]+(${DQ_TOKEN}|[^\s:=]\S*)`,
  'gi',
);

// Shapes whose secret is not the first word after one fixed keyword. Each
// pattern is (everything kept)(the secret). They run before the device rule.
const SECRET = `(${DQ_TOKEN}|${SQ_TOKEN}|\\S+)`;
const shape = (kept: string, flags = 'gi', secret = SECRET) => new RegExp(`(${kept})${secret}`, flags);
const POSITIONED_SECRETS: readonly RegExp[] = [
  // IOS `tacacs server` / `radius server` blocks: a line of its own, ` key 7 …`
  // or ` key …`. `key chain X` and a key chain's `key 1` name no secret.
  shape(String.raw`^[ \t]*key[ \t]+\d[ \t]+`, 'gm'),
  /^([ \t]+key[ \t]+)(?!chain\b|\d+[ \t\r]*$)(\S+)(?=[ \t\r]*$)/gm,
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
  shape(String.raw`\b(?:standby|vrrp)[ \t]+(?:\d+[ \t]+)?authentication[ \t]+(?:text[ \t]+)?(?!md5\b)`),
  // Command lines and HTTP.
  shape(String.raw`\bsshpass[ \t]+-p[ \t]*`),
  shape(String.raw`\bcurl\b[^\n]{0,500}?[ \t](?:-u|--user)[ \t]*["']?[^\s:"']+:`, 'gi', String.raw`([^\s"']+)`),
  shape(String.raw`\bAuthorization["']?[ \t]*[:=][ \t]*["']?(?:Basic|Digest|Token|ApiKey)[ \t]+`, 'gi', String.raw`([^\s"']+)`),
  /(\b[a-z][a-z0-9+.-]{0,20}:\/\/[^\s/:@]{0,256}:)([^\s/]{1,256})(?=@)/gi,
];

// Words that follow `pre-shared-key` in a line whose secret a pattern
// above has already replaced. Masking them too would only hide the peer.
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
// clear. These take the base64 lines next to a lone marker. They run after the
// block pattern, whose output (`<redacted>` beside each marker) they never match.
const PEM_HEAD_ONLY_PATTERN = /(-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----)(?:\r?\n[A-Za-z0-9+/=]+)+/g;
// The tail-only case is a walk, not a regex: a lookahead for END after a run of
// base64 lines backtracks line by line when no END follows, which is quadratic
// on ordinary output made of such lines (`seq 1 100000`, a hex dump).
const PEM_END_LINE = /^-----END [A-Z0-9 ]*PRIVATE KEY-----/;
const BASE64_LINE = /^[A-Za-z0-9+/=]+\r?$/;

const REDACTED = '<redacted>';

/** Replaces the run of base64 lines just above each lone END marker. */
function redactPemTails(text: string): string {
  if (!text.includes('-----END ')) return text;
  const lines = text.split('\n');
  for (let i = 1; i < lines.length; i++) {
    if (!PEM_END_LINE.test(lines[i])) continue;
    let top = i;
    while (top > 0 && BASE64_LINE.test(lines[top - 1])) top--;
    if (top < i) {
      lines.splice(top, i - top, REDACTED);
      i = top + 1;
    }
  }
  return lines.join('\n');
}

/**
 * Replace secret-looking values (password/api-key/token/… assignments and
 * `Bearer …` headers) with `<redacted>`, WITHOUT truncating. Use this on
 * everything an AI app reads over MCP (screens, new output, logs), so secrets in
 * scrollback aren't shipped verbatim. Truncation is deliberately omitted — the AI needs the full context.
 */
export function redactSecrets(message: string): string {
  let result = message.replace(
    KEYED_VALUE_PATTERN,
    (_match, prefix: string, dquoted?: string, squoted?: string) => {
      if (dquoted !== undefined) return `${prefix}"${REDACTED}"`;
      if (squoted !== undefined) return `${prefix}'${REDACTED}'`;
      return `${prefix}${REDACTED}`;
    },
  );
  result = result.replace(BEARER_HEADER_PATTERN, (_m, prefix: string) => `${prefix}${REDACTED}`);
  for (const pattern of POSITIONED_SECRETS) {
    result = result.replace(pattern, (_m, kept: string) => `${kept}${REDACTED}`);
  }
  // After the keyed rule, so `password: hunter2` is already handled and this only
  // sees the space-separated device-config form.
  result = result.replace(
    DEVICE_CONFIG_PATTERN,
    (match: string, key: string, prefix: string, value: string, offset: number, text: string) => {
      if (QUALIFIERS.has(value.toLowerCase())) {
        const rest = text.slice(offset + match.length).split('\n', 1)[0];
        if (rest.includes(REDACTED)) return match;
      }
      // An explicit id / cipher (`password 7 …`, `… 1 md5 …`) is device syntax,
      // never prose, so the stop-word guard only applies to the bare form.
      if (!prefix && PROSE_FOLLOWERS.has(value.toLowerCase())) return match;
      return `${key}${prefix} ${REDACTED}`;
    },
  );
  result = result.replace(PEM_BLOCK_PATTERN, (_m, begin: string, end: string) => `${begin}\n${REDACTED}\n${end}`);
  result = result.replace(PEM_HEAD_ONLY_PATTERN, (_m, begin: string) => `${begin}\n${REDACTED}`);
  result = redactPemTails(result);
  return result;
}

export function redactSensitive(message: string): string {
  let result = redactSecrets(message);
  if (result.length > MAX_LOG_MESSAGE_LENGTH) {
    result = `${result.slice(0, MAX_LOG_MESSAGE_LENGTH)}...<truncated>`;
  }
  return result;
}
