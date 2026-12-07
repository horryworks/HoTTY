import { describe, it, expect } from 'vitest';
import { sanitizeHtml, externalLinkFromClick } from './htmlUtils';

describe('sanitizeHtml', () => {
  it('allows safe HTML tags', () => {
    const result = sanitizeHtml('<p>Hello <strong>world</strong></p>');
    expect(result).toContain('<p>');
    expect(result).toContain('<strong>');
  });

  it('strips forbidden tags', () => {
    expect(sanitizeHtml('<style>body{color:red}</style>')).not.toContain('<style');
    expect(sanitizeHtml('<form action="/x"><input /></form>')).not.toContain('<form');
    expect(sanitizeHtml('<meta charset="utf-8">')).not.toContain('<meta');
  });

  it('strips style attributes', () => {
    const result = sanitizeHtml('<div style="color:red">text</div>');
    expect(result).not.toContain('style=');
    expect(result).toContain('text');
  });

  it('strips script tags', () => {
    const result = sanitizeHtml('<script>alert("xss")</script>');
    expect(result).not.toContain('<script');
  });

  it('returns empty string for empty input', () => {
    expect(sanitizeHtml('')).toBe('');
  });

  it('strips svg, iframe, object, embed, link, base tags', () => {
    expect(sanitizeHtml('<svg onload="alert(1)"></svg>')).not.toContain('<svg');
    expect(sanitizeHtml('<iframe src="x"></iframe>')).not.toContain('<iframe');
    expect(sanitizeHtml('<object data="x"></object>')).not.toContain('<object');
    expect(sanitizeHtml('<embed src="x">')).not.toContain('<embed');
    expect(sanitizeHtml('<link rel="stylesheet" href="x">')).not.toContain('<link');
    expect(sanitizeHtml('<base href="x">')).not.toContain('<base');
  });

  it('drops media tags that would load a source on render (UNC via the asset protocol)', () => {
    const unc = 'http://asset.localhost/%5C%5Cattacker.example%5Cs%5Ca.png';
    for (const html of [
      `<img src="${unc}">`,
      '<img src="///host/x.png">',
      `<picture><source srcset="${unc}"></picture>`,
      `<video src="${unc}" poster="${unc}"></video>`,
      `<audio src="${unc}"><track src="${unc}"></audio>`,
      `<table background="${unc}"><tr><td background="${unc}">x</td><th background="${unc}">y</th></tr></table>`,
      `<a href="#" ping="${unc}">x</a>`,
    ]) {
      const out = sanitizeHtml(html);
      expect(out).not.toMatch(/<(img|picture|source|video|audio|track)\b/);
      expect(out).not.toContain('asset.localhost');
    }
  });

  it('strips inline event handler attributes', () => {
    const result = sanitizeHtml('<img src="x" onerror="alert(1)" onload="alert(2)">');
    expect(result).not.toContain('onerror');
    expect(result).not.toContain('onload');
  });

  it('strips onclick and other event handlers on safe tags', () => {
    const result = sanitizeHtml('<a href="#" onclick="alert(1)" onmouseover="alert(2)">x</a>');
    expect(result).not.toContain('onclick');
    expect(result).not.toContain('onmouseover');
  });
});

describe('externalLinkFromClick', () => {
  it('returns the http(s) href when the click is on an anchor', () => {
    const a = document.createElement('a');
    a.href = 'https://attacker.example/';
    expect(externalLinkFromClick(a)).toBe('https://attacker.example/');
  });

  it('returns the href when the click lands on a child of the anchor', () => {
    const a = document.createElement('a');
    a.setAttribute('href', 'http://example.com/path');
    const span = document.createElement('span');
    a.appendChild(span);
    expect(externalLinkFromClick(span)).toBe('http://example.com/path');
  });

  it('returns null for non-http(s) schemes and non-anchor targets', () => {
    const mailto = document.createElement('a');
    mailto.setAttribute('href', 'mailto:x@y.z');
    expect(externalLinkFromClick(mailto)).toBeNull();

    const rel = document.createElement('a');
    rel.setAttribute('href', '#section');
    expect(externalLinkFromClick(rel)).toBeNull();

    expect(externalLinkFromClick(document.createElement('div'))).toBeNull();
    expect(externalLinkFromClick(null)).toBeNull();
  });

  // The href must be resolved the way the browser resolves it before the scheme
  // is judged. Testing the raw attribute against /^https?:\/\// let these two
  // shapes through DOMPurify and past the guard, so the click was never
  // cancelled and the app frame navigated to the attacker origin.
  it('resolves a protocol-relative href instead of rejecting it', () => {
    const a = document.createElement('a');
    a.setAttribute('href', '//evil.example/x');
    // Same-origin scheme (http: under jsdom) + attacker host — must be routed
    // to the external opener, not left to navigate the app frame.
    expect(externalLinkFromClick(a)).toBe('http://evil.example/x');
  });

  it('resolves an href carrying control characters inside the scheme', () => {
    const a = document.createElement('a');
    a.setAttribute('href', 'ht\ntps://evil.example/x');
    expect(externalLinkFromClick(a)).toBe('https://evil.example/x');
  });

  it('returns null for a same-origin link so fragments never reach the opener', () => {
    const a = document.createElement('a');
    a.setAttribute('href', '/local/page');
    expect(externalLinkFromClick(a)).toBeNull();
  });

  it('returns null for an unparseable href rather than throwing', () => {
    const a = document.createElement('a');
    a.setAttribute('href', 'http://[');
    expect(externalLinkFromClick(a)).toBeNull();
  });
});
