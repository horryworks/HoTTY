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

describe('redactSecrets — secrets that do not follow a bare keyword', () => {
  const S = 'Zq9xVb3Kd';

  it.each([
    `DB_PASSWORD=${S}`,
    `export MYSQL_ROOT_PASSWORD="${S}"`,
    `DB_PASS=${S}`,
    `GITHUB_TOKEN=${S}`,
    `AWS_SECRET_ACCESS_KEY=${S}`,
    `OPENAI_API_KEY: ${S}`,
    `{"dbPassword": "${S}"}`,
    `tacacs server T1\n address ipv4 192.0.2.1\n key 7 ${S}`,
    `radius server R1\r\n key ${S}\r\n!`,
    `radius-server host 192.0.2.1 auth-port 1812 key ${S}`,
    `pre-shared-key address 192.0.2.1 255.255.255.0 key ${S}`,
    `pre-shared-key address 192.0.2.1 key 6 ${S}`,
    `pre-shared-key local ${S}`,
    `pre-shared-key ascii-text "${S} two"`,
    `snmp-server user u g v3 auth sha ${S} priv aes 128 ${S}`,
    `snmp-server user u g v3 auth md5 ${S} priv des ${S}`,
    `snmp-server user u network-admin auth sha 0x${S} priv 0x${S} localizedkey`,
    `snmp-server host 192.0.2.1 ${S}`,
    `snmp-server host 192.0.2.1 traps version 2c ${S} bgp`,
    `wpa-psk ascii 0 ${S}`,
    `standby 1 authentication ${S}`,
    `set password "${S} ${S}"`,
    `git clone https://user:${S}@example.com/r.git`,
    `Authorization: Basic ${S}==`,
    `curl -s -u user:${S} https://example.com/`,
    `sshpass -p ${S} ssh user@192.0.2.1`,
    `sshpass -p'${S}' ssh user@192.0.2.1`,
    // An escaped quote does not end the value, nor does text glued to it.
    `password "ab\\"${S}"`,
    `set password "ab\\"cd ${S}"`,
    `password "ab"${S}`,
    `sshpass -p "ab\\"${S}" ssh user@192.0.2.1`,
    `sshpass -p 'ab\\'${S}' ssh user@192.0.2.1`,
    `DB_PASSWORD="ab\\"${S}"`,
    `{"password": "ab\\"${S}", "user": "x"}`,
    `DB_PASSWORD="ab"${S}`,
    // A value that ends in a backslash must not hide where the next one starts.
    `password="abc\\" token="${S}"`,
    `password="abc\\" token="cd ${S}"`,
    `password='abc\\' token='cd ${S}'`,
    `set password 'ab cd ${S}'`,
    `password="ab"&token="cd ${S}"`,
    `password="ab"|token="cd ${S}"`,
    `<user password="ab"/><token="cd ${S}">`,
    `token:'ab'&token: "${S}"`,
    `$env:DB_PASSWORD="C:\\ab\\"; $env:API_TOKEN="cd ${S}"`,
    `db.password="C:\\ab\\" db.token="cd ${S}"`,
    `password="C:\\ab\\" user=bob token="cd ${S}"`,
    `password="ab\\" && export TOKEN="cd ${S}"`,
    `password="ab\\" ${S}=" user=bob`,
    `{"password":"ab\\" ${S}=","user":"bob"}`,
    `password="ab\\" set secret "cd ${S}"`,
    `token="ab\\" ${S}="&PWD:'x'`,
    `DB_PASSWORD='ab'\\''${S}'`,
    `sshpass -p "ab"&sshpass -p "${S}"`,
    `pre-shared-key 'ab cd ${S}'`,
  ])('masks %j', (line) => {
    const out = redactSecrets(line);
    expect(out).toContain('<redacted>');
    expect(out).not.toContain(S);
    // Nothing is left to mask, and a second pass changes nothing.
    expect(redactSecrets(out)).toBe(out);
  });

  it('keeps the peer and the algorithm readable', () => {
    expect(redactSecrets(` pre-shared-key address 192.0.2.1 255.255.255.0 key ${S}`))
      .toBe(' pre-shared-key address 192.0.2.1 255.255.255.0 key <redacted>');
    expect(redactSecrets(`snmp-server user u g v3 auth sha ${S} priv aes 128 ${S}`))
      .toBe('snmp-server user u g v3 auth sha <redacted> priv aes 128 <redacted>');
    expect(redactSecrets(`https://user:${S}@example.com/a`)).toBe('https://user:<redacted>@example.com/a');
  });

  it.each([
    'passwordless=true',
    'key chain OSPF\n key 1\n!',
    'snmp-server host 192.0.2.1 source-interface loopback0',
    'http://example.com:8080/path and ssh://host:22/',
    'max_tokens=4096',
    '<user name="x">bob</user>',
    'ntp server 192.0.2.1 key 5 prefer',
    'interface Gi0/1\n standby 1 ip 192.0.2.1\n standby 1 priority 110',
    'crypto key generate rsa modulus 2048',
    'The key points are listed below.',
  ])('leaves %j alone', (line) => {
    expect(redactSecrets(line)).toBe(line);
  });

  it('keeps what follows a quoted value', () => {
    expect(redactSecrets('password="ab"|user=bob|role=admin')).toBe('password="<redacted>"|user=bob|role=admin');
    expect(redactSecrets('<user password="ab">bob</user>')).toBe('<user password="<redacted>">bob</user>');
    expect(redactSecrets('password="ab">log.txt')).toBe('password="<redacted>">log.txt');
  });

  it('ends a quoted value at its own quote', () => {
    expect(redactSecrets('{"password": "ab\\\\", "user": "x"}')).toBe('{"password": "<redacted>", "user": "x"}');
    expect(redactSecrets('{"password":"ab\\"c","user":"x"}')).toBe('{"password":"<redacted>","user":"x"}');
  });

  it('stays fast on long lines', () => {
    const started = performance.now();
    for (const line of ['a-'.repeat(50_000), 'curl '.repeat(20_000), 'a.'.repeat(50_000), 'priv '.repeat(20_000), ' key'.repeat(20_000), 'password='.repeat(20_000), `password "${'\\\\'.repeat(50_000)}`]) {
      redactSecrets(line);
    }
    expect(performance.now() - started).toBeLessThan(3000);
  });
});

// Forms found readable by an AI app in the v2.2.4 security review.
describe('redactSecrets — device lines and tokens that used to stay readable', () => {
  const K = 'LEAKLEAK99';

  it.each([
    `ip ospf message-digest-key 1 md5 7 ${K}`,
    `enable secret level 15 5 ${K}`,
    `client 192.0.2.1 server-key 7 ${K}`,
    `glbp 10 authentication text ${K}`,
    `ip nhrp authentication ${K}`,
    ` set passphrase ENC ${K}`,
    `wpa-passphrase ${K}`,
    `set auth-pwd ENC ${K}`,
    `key-octet-string 7 ${K}`,
    `snmp-agent usm-user v3 u authentication-mode sha cipher ${K}`,
    `snmp-agent usm-user v3 u privacy-mode aes128 cipher ${K}`,
    `ospf authentication-mode simple cipher ${K}`,
    `deploy --token ${K}`,
    `snmpget -v2c -c ${K} 192.0.2.1 sysDescr`,
    `mysql -u root -p${K}`,
    `redis-cli -a ${K}`,
    `echo '${K}' | sudo -S ls`,
    `Cookie: session=${K}`,
    `Server=db;Uid=sa;Pwd=${K};`,
    `Server=db;Uid=sa;Pwd="${K}";`,
    `Server=db;Uid=sa;Pwd='a b;${K}';`,
    `Cookie: sid="${K}"`,
    `{"Cookie":"a=1; sid=${K}"}`,
    `Set-Cookie: sid="${K}"; HttpOnly`,
    `curl -H "Cookie: a=1" -H "Cookie: sid=${K}"`,
  ])('masks the secret in %j', (line) => {
    expect(redactSecrets(line)).not.toContain(K);
  });

  it.each([
    `Authorization: Bearer "${K}"`,
    `Authorization: Bearer '${K}'`,
    `Uid=sa;Pwd={a b;${K}};Server=db`,
    `Uid=sa;Password={a }};${K}};Server=db`,
    `Server=db;Pwd="a ""${K}"" b";`,
    `{"c":"Server=db;Pwd=\\"a ${K}\\";"}`,
    `{"c":"Server=db;Password=\\"a ${K}\\";"}`,
    `Pwd=${K};Server=db`,
    `Password={a ${K}};Server=db`,
    `{"name":"Cookie","value":"sid=${K}"}`,
    `{\n  "name": "Set-Cookie",\n  "value": "a=\\"b\\"; sid=${K}"\n}`,
    `"cookies": [\n  { "name": "sid", "value": "${K}" }\n]`,
    `curl -b "sid=${K}" http://example.com`,
    `curl -b a=1 -b "sid=${K}" http://example.com`,
    `curl -sb 'a=1; sid=${K}' http://example.com`,
    `curl --cookie=sid=${K} http://example.com`,
    `curl 'http://example.com' \\\n  -b 'a=1; sid=${K}'`,
    `cookie=sid=${K}`,
    `document.cookie = "a=1; sid=${K}"`,
    `Cookies: a=1; sid=${K}`,
    `Set-Cookie2: sid=${K}`,
  ])('masks a secret written in another way: %j', (text) => {
    expect(redactSecrets(text)).not.toContain(K);
  });

  it.each([
    'PWD=/home/alice',
    'PWD=/home/alice ls -la',
    'curl -v http://example.com',
    'curl --cookie-jar jar.txt http://example.com',
    'if (cookie == null) return;',
  ])('leaves %j readable', (text) => {
    expect(redactSecrets(text)).toBe(text);
  });

  // A value that runs over the BEGIN marker must not hide the key from the PEM rules.
  it.each([
    `curl -H "Cookie: sid=abc" -d "-----BEGIN PRIVATE KEY-----\n> ${K}\n> -----END PRIVATE KEY-----"`,
    `Cookie: a=1 -----BEGIN PRIVATE KEY-----\n  ${K}\n  -----END PRIVATE KEY-----`,
    `Cookie: a=1 -----BEGIN PRIVATE KEY-----\n${K}\n${K}`,
    `x;pwd="-----BEGIN PRIVATE KEY-----\n> ${K}\n> -----END PRIVATE KEY-----"`,
    `x;pwd="-----BEGIN PRIVATE KEY-----\n${K}`,
    `${K}\ncookie=abc\n-----END PRIVATE KEY-----`,
  ])('masks a private key next to another masked value: %j', (text) => {
    expect(redactSecrets(text)).not.toContain(K);
  });

  it('masks a token by its own format, with no keyword near it', () => {
    const body = 'aB3'.repeat(16);
    for (const token of [
      `ghp_${body}`,
      `glpat-${body}`,
      `xoxb-${body}`,
      `eyJ${body}.eyJ${body}.${body}`,
      `$6$salt$${body}`,
      `%^%#${body}%^%#`,
    ]) {
      expect(redactSecrets(`value ${token} end`)).not.toContain(body);
    }
  });

  it.each([
    'debug1: Offering public key: sk-ssh-ed25519@openssh.com',
    'snmp-server enable traps',
    'show interfaces status',
    'authentication-mode aaa',
  ])('leaves %j alone', (line) => {
    expect(redactSecrets(line)).toBe(line);
  });
});
