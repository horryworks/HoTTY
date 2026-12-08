import { describe, it, expect } from 'vitest';
import { redactSecrets, redactSensitive, MAX_LOG_MESSAGE_LENGTH } from './redaction';

describe('redactSensitive', () => {
  it('redacts password=value', () => {
    expect(redactSensitive('password=hunter2')).toBe('password=<redacted>');
  });

  it('redacts password: "value"', () => {
    expect(redactSensitive('password: "hunter2"')).toBe('password: "<redacted>"');
  });

  it('redacts JSON-style "apiKey":"value"', () => {
    expect(redactSensitive('"apiKey":"sk-abc123"')).toBe('"apiKey":"<redacted>"');
  });

  it('redacts api_key with underscore', () => {
    expect(redactSensitive('api_key=xyz')).toBe('api_key=<redacted>');
  });

  it('redacts api-key with hyphen', () => {
    expect(redactSensitive('api-key=xyz')).toBe('api-key=<redacted>');
  });

  it('redacts secret, token, clientSecret, privateKey, refreshToken', () => {
    expect(redactSensitive('secret=abc')).toBe('secret=<redacted>');
    expect(redactSensitive('token=abc')).toBe('token=<redacted>');
    expect(redactSensitive('clientSecret=abc')).toBe('clientSecret=<redacted>');
    expect(redactSensitive('client_secret=abc')).toBe('client_secret=<redacted>');
    expect(redactSensitive('privateKey=abc')).toBe('privateKey=<redacted>');
    expect(redactSensitive('refresh_token=abc')).toBe('refresh_token=<redacted>');
  });

  it('redacts private-key passphrases in both spellings', () => {
    // `privateKeyPassphrase` is the field name used throughout the host tree
    // and the SSH connect path; `passphrase` is what a key-generation error
    // or a bare form field would carry.
    expect(redactSensitive('passphrase=hunter2')).toBe('passphrase=<redacted>');
    expect(redactSensitive('privateKeyPassphrase=hunter2')).toBe(
      'privateKeyPassphrase=<redacted>',
    );
    expect(redactSensitive('private_key_passphrase: "hunter2"')).toBe(
      'private_key_passphrase: "<redacted>"',
    );
    expect(redactSecrets('{"privateKeyPassphrase":"hunter2"}')).not.toContain('hunter2');
  });

  it('redacts the host privileged-mode password field', () => {
    expect(redactSensitive('enablePassword=hunter2')).toBe('enablePassword=<redacted>');
    expect(redactSecrets('{"enablePassword":"hunter2"}')).not.toContain('hunter2');
  });

  it('redacts Bearer tokens', () => {
    expect(redactSensitive('Authorization: Bearer eyJhbGc.payload.sig')).toBe(
      'Authorization: Bearer <redacted>',
    );
  });

  it('is case-insensitive on keys', () => {
    expect(redactSensitive('PASSWORD=abc')).toBe('PASSWORD=<redacted>');
    expect(redactSensitive('Password: "abc"')).toBe('Password: "<redacted>"');
  });

  it('redacts multiple occurrences in one string', () => {
    expect(redactSensitive('password=a token=b')).toBe('password=<redacted> token=<redacted>');
  });

  it('does not redact innocuous fields', () => {
    expect(redactSensitive('username=alice host=example.com port=22')).toBe(
      'username=alice host=example.com port=22',
    );
  });

  it('does not match partial-word matches inside identifiers', () => {
    // "passwordless" should not be redacted (full-word boundary)
    expect(redactSensitive('passwordless=true')).toBe('passwordless=true');
  });

  it('truncates messages longer than the cap and appends marker', () => {
    const long = 'a'.repeat(MAX_LOG_MESSAGE_LENGTH + 100);
    const out = redactSensitive(long);
    expect(out.length).toBe(MAX_LOG_MESSAGE_LENGTH + '...<truncated>'.length);
    expect(out.endsWith('...<truncated>')).toBe(true);
  });

  it('leaves short messages untouched', () => {
    expect(redactSensitive('connecting to example.com')).toBe('connecting to example.com');
  });
});

// Network-device configuration is SPACE-separated, so none of it matches the
// keyed `key: value` / `key=value` rule. It is the dominant secret shape in this
// app's content — a `show running-config` the AI asked for egresses verbatim to a
// third-party provider — so it gets its own rule.
describe('redactSecrets — space-separated device config', () => {
  it('redacts an IOS-style encoded password and secret, keeping the encoding digit', () => {
    expect(redactSecrets(' password 7 08701E1D')).toBe(' password 7 <redacted>');
    expect(redactSecrets('enable secret 5 $1$abc$defghi')).toBe('enable secret 5 <redacted>');
  });

  it('redacts an unencoded password / secret value', () => {
    expect(redactSecrets(' password hunter2')).toBe(' password <redacted>');
    expect(redactSecrets('username alice privilege 15 password s3cr3t')).toContain('password <redacted>');
  });

  it('redacts SNMP community strings but keeps the trailing access mode readable', () => {
    expect(redactSecrets('snmp-server community public RO')).toBe('snmp-server community <redacted> RO');
  });

  it('redacts crypto key material', () => {
    expect(redactSecrets(' key-string myPreSharedKey')).toBe(' key-string <redacted>');
    expect(redactSecrets(' pre-shared-key abc123')).toBe(' pre-shared-key <redacted>');
  });

  // Huawei VRP spells its ciphers and SNMP lines differently from IOS; a `show
  // run` from a USG shipped these verbatim.
  it('redacts Huawei VRP cipher forms and the community after an access mode', () => {
    expect(redactSecrets(' local-user admin password irreversible-cipher $1a$abc$def'))
      .toBe(' local-user admin password irreversible-cipher <redacted>');
    expect(redactSecrets(' snmp-agent community read cipher %^%#abc==%^%#'))
      .toBe(' snmp-agent community read cipher <redacted>');
    expect(redactSecrets(' snmp-agent community write public123'))
      .toBe(' snmp-agent community write <redacted>');
    expect(redactSecrets(' hwtacacs-server shared-key cipher %^%#xyz%^%#'))
      .toBe(' hwtacacs-server shared-key cipher <redacted>');
  });

  it('redacts AAA and IKE keys that follow a bare `key` keyword', () => {
    expect(redactSecrets('tacacs-server key 7 0822455D0A16')).toBe('tacacs-server key 7 <redacted>');
    expect(redactSecrets('radius-server key RadKey!')).toBe('radius-server key <redacted>');
    expect(redactSecrets('crypto isakmp key MyIkeKey address 192.0.2.1'))
      .toBe('crypto isakmp key <redacted> address 192.0.2.1');
  });

  // `message-digest-key 1 md5 KEY` puts an id AND a cipher name before the secret.
  // Treating either as the value would redact the wrong token and ship the key.
  it('skips over a key id and a cipher name to redact the actual key', () => {
    expect(redactSecrets(' ip ospf message-digest-key 1 md5 ospfKey'))
      .toBe(' ip ospf message-digest-key 1 md5 <redacted>');
    expect(redactSecrets(' authentication-key sha256 theRealKey'))
      .toBe(' authentication-key sha256 <redacted>');
  });

  it('never reaches across a line break to redact the next line\'s first token', () => {
    expect(redactSecrets('no service password-encryption\nhostname sw-01'))
      .toContain('hostname sw-01');
    expect(redactSecrets(' password\ninterface Vlan1')).toContain('interface Vlan1');
  });

  it('redacts every occurrence in a multi-line config dump', () => {
    const out = redactSecrets(
      'line vty 0 4\n password 7 08701E1D\n transport input ssh\nsnmp-server community private RW\n',
    );
    expect(out).not.toContain('08701E1D');
    expect(out).not.toContain('private');
    expect(out).toContain('transport input ssh');
  });

  it('leaves ordinary prose alone so the model keeps real context', () => {
    expect(redactSecrets('the password is wrong')).toBe('the password is wrong');
    expect(redactSecrets('Your password has expired')).toBe('Your password has expired');
    expect(redactSecrets('% Login invalid, password required')).toBe('% Login invalid, password required');
  });

  it('still redacts a device value even when it looks like a word, given an encoding digit', () => {
    expect(redactSecrets(' password 7 invalid')).toBe(' password 7 <redacted>');
  });

  it('does not double-mangle the keyed form the first rule already handled', () => {
    expect(redactSecrets('password: hunter2')).toBe('password: <redacted>');
    expect(redactSecrets('password = hunter2')).toBe('password = <redacted>');
    expect(redactSecrets('"apiKey": "abc123"')).toBe('"apiKey": "<redacted>"');
  });

  it('does not match a partial word', () => {
    expect(redactSecrets('passwordless auth enabled')).toBe('passwordless auth enabled');
  });
});

describe('redactSecrets — PEM private keys', () => {
  it('collapses a private-key body but keeps the markers', () => {
    const pem = [
      '-----BEGIN OPENSSH PRIVATE KEY-----',
      'b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAAB',
      'AAAAMwAAAAtzc2gtZWQyNTUxOQAAACBmYWtlZmFrZWZha2VmYWtl',
      '-----END OPENSSH PRIVATE KEY-----',
    ].join('\n');
    const out = redactSecrets(`before\n${pem}\nafter`);
    expect(out).toContain('-----BEGIN OPENSSH PRIVATE KEY-----');
    expect(out).toContain('-----END OPENSSH PRIVATE KEY-----');
    expect(out).toContain('<redacted>');
    expect(out).not.toContain('b3BlbnNzaC1rZXktdjEA');
    expect(out).toContain('before');
    expect(out).toContain('after');
  });

  it('handles the RSA and EC header variants', () => {
    for (const kind of ['RSA', 'EC', '']) {
      const label = kind ? `${kind} PRIVATE KEY` : 'PRIVATE KEY';
      const out = redactSecrets(`-----BEGIN ${label}-----\nSECRETBODY\n-----END ${label}-----`);
      expect(out, label).not.toContain('SECRETBODY');
    }
  });

  it('redacts a key whose END line is outside the text', () => {
    const head = [
      '$ cat id_ed25519',
      '-----BEGIN OPENSSH PRIVATE KEY-----',
      'b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAAB',
      'AAAAMwAAAAtzc2gtZWQyNTUxOQAAACBmYWtlZmFrZWZha2VmYWtl',
    ].join('\n');
    const out = redactSecrets(head);
    expect(out).not.toContain('b3BlbnNzaC1rZXktdjEA');
    expect(out).not.toContain('AAAAMwAAAAtzc2gt');
    expect(out).toContain('$ cat id_ed25519');
    expect(out).toContain('-----BEGIN OPENSSH PRIVATE KEY-----\n<redacted>');
  });

  it('redacts a key whose BEGIN line is outside the text', () => {
    const tail = [
      'b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAAB',
      'AAAAMwAAAAtzc2gtZWQyNTUxOQAAACBmYWtlZmFrZWZha2VmYWtl',
      'Ag==',
      '-----END OPENSSH PRIVATE KEY-----',
      'user@host:~$',
    ].join('\n');
    const out = redactSecrets(tail);
    expect(out).not.toContain('b3BlbnNzaC1rZXktdjEA');
    expect(out).not.toContain('Ag==');
    expect(out).toContain('<redacted>\n-----END OPENSSH PRIVATE KEY-----');
    expect(out).toContain('user@host:~$');
  });

  it('stays fast on long output made of base64-looking lines', () => {
    // `seq 1 200000`: every line is base64-shaped and no END follows. A
    // lookahead regex backtracked line by line here (quadratic).
    const lines = Array.from({ length: 200_000 }, (_, i) => String(i + 1)).join('\n');
    const started = performance.now();
    expect(redactSecrets(lines)).toBe(lines);
    expect(redactSecrets(`${lines}\n-----END RSA PRIVATE KEY-----`)).toBe(
      '<redacted>\n-----END RSA PRIVATE KEY-----',
    );
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it('keeps CRLF line ends around a redacted tail', () => {
    const tail = 'QUJD\r\nREVG\r\n-----END RSA PRIVATE KEY-----\r\n$ ';
    expect(redactSecrets(tail)).toBe('<redacted>\n-----END RSA PRIVATE KEY-----\r\n$ ');
  });

  it('leaves a whole key redacted exactly once', () => {
    const pem = '-----BEGIN RSA PRIVATE KEY-----\nSECRETBODY\n-----END RSA PRIVATE KEY-----';
    expect(redactSecrets(pem)).toBe('-----BEGIN RSA PRIVATE KEY-----\n<redacted>\n-----END RSA PRIVATE KEY-----');
  });

  it('leaves a public key alone', () => {
    const pub = '-----BEGIN PUBLIC KEY-----\nMFkwEwYHKoZIzj0CAQ\n-----END PUBLIC KEY-----';
    expect(redactSecrets(pub)).toBe(pub);
  });
});

// FortiOS writes stored secrets as `ENC <value>`. For non-admin secrets that
// value is reversible with a known key, so it must not reach the AI provider.
describe('redactSecrets — FortiOS ENC secrets', () => {
  it('redacts the value after ENC, not the ENC marker', () => {
    const out = redactSecrets('    set password ENC SH2aBcDeFgHiJkLmNoP=');
    expect(out).not.toContain('SH2aBcDeFgHiJkLmNoP');
    expect(out).toContain('set password ENC <redacted>');
  });

  it('redacts the one-word FortiOS secret keys', () => {
    for (const line of [
      '    set passwd ENC Zm9vYmFyYmF6cXV4',
      '    set psksecret ENC Zm9vYmFyYmF6cXV4',
      '    set sso-password ENC Zm9vYmFyYmF6cXV4',
      '    set key ENC Zm9vYmFyYmF6cXV4',
      '    set secret ENC Zm9vYmFyYmF6cXV4',
    ]) {
      expect(redactSecrets(line), line).not.toContain('Zm9vYmFyYmF6cXV4');
    }
  });

  it('keeps ordinary prose about secrets', () => {
    const prose = 'the secret is to restart the service';
    expect(redactSecrets(prose)).toBe(prose);
  });
});
