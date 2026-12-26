import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { WhoisPane } from './WhoisPane';
import { dayOf, parseWhoisError } from './whoisFormat';
import { clearAllPaneMemory } from '../../hooks/usePaneMemory';
import type { WhoisReport } from '../../types/appTypes';

const service = vi.hoisted(() => ({ whoisLookup: vi.fn(), writeClipboard: vi.fn() }));
vi.mock('../../services/tauriService', () => ({ tauriService: service }));

const report = (over: Partial<WhoisReport> = {}): WhoisReport => ({
  query: '198.51.100.7', kind: 'ip', found: true, special: null, source: 'rdap.example.net',
  holder: 'Example LLC', holderHidden: false, network: 'EXNET', country: 'US',
  range: '198.51.100.0 - 198.51.100.255', cidrs: ['198.51.100.0/24'], registrar: null,
  abuse: ['abuse@example.com'], contacts: [], created: '2020-01-02T03:04:05Z', expires: null,
  updated: null, states: ['active'], nameServers: [],
  origin: { prefix: '198.51.100.0/24', asns: [{ asn: 64500, name: 'EXAMPLE' }] },
  raw: [{ source: 'rdap.example.net', text: '{"name":"EXNET"}' }],
  ...over,
});

const input = () => screen.getByRole('textbox');
const search = (text: string) => {
  fireEvent.change(input(), { target: { value: text } });
  fireEvent.submit(input().closest('form')!);
};

beforeEach(() => {
  clearAllPaneMemory();
  service.whoisLookup.mockReset();
  service.writeClipboard.mockReset().mockResolvedValue(undefined);
});

describe('WhoisPane', () => {
  it('asks nobody until Search is pressed, and not for an empty box', () => {
    render(<WhoisPane paneId="wh-1" active />);
    fireEvent.change(input(), { target: { value: '198.51.100.7' } });
    expect(service.whoisLookup).not.toHaveBeenCalled();
    search('   ');
    expect(service.whoisLookup).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Search' })).toHaveProperty('disabled', true);
  });

  it('takes the cursor when it becomes the active pane, while the box is empty', () => {
    const { rerender } = render(<WhoisPane paneId="wh-1" active={false} />);
    expect(document.activeElement).not.toBe(input());
    rerender(<WhoisPane paneId="wh-1" active />);
    expect(document.activeElement).toBe(input());
  });

  it('leaves the cursor alone when it comes back with a query in the box', () => {
    const first = render(<WhoisPane paneId="wh-1" active />);
    fireEvent.change(input(), { target: { value: 'example.com' } });
    first.unmount();
    render(<WhoisPane paneId="wh-1" active />);
    expect(input()).toHaveProperty('value', 'example.com');
    expect(document.activeElement).not.toBe(input());
  });

  it('shows who holds an address, and copies the abuse address', async () => {
    service.whoisLookup.mockResolvedValue(report());
    render(<WhoisPane paneId="wh-1" active />);
    search('198.51.100.7');
    expect(await screen.findByText('Example LLC')).toBeTruthy();
    expect(screen.getByText('2020-01-02')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Copy abuse@example.com' }));
    expect(service.writeClipboard).toHaveBeenCalledWith('abuse@example.com');
    expect(await screen.findByText('Copied')).toBeTruthy();
  });

  it('looks up the announcing AS when it is pressed', async () => {
    service.whoisLookup.mockResolvedValue(report());
    render(<WhoisPane paneId="wh-1" active />);
    search('198.51.100.7');
    fireEvent.click(await screen.findByRole('button', { name: 'AS64500' }));
    expect(service.whoisLookup).toHaveBeenLastCalledWith('AS64500');
    expect(input()).toHaveProperty('value', 'AS64500');
    await screen.findByText('Example LLC');
  });

  it('tells a failed routing lookup from an address nobody announces', async () => {
    service.whoisLookup.mockResolvedValueOnce(report({ origin: null }));
    render(<WhoisPane paneId="wh-1" active />);
    search('198.51.100.7');
    expect(await screen.findByText('Could not be checked')).toBeTruthy();
    service.whoisLookup.mockResolvedValueOnce(report({ origin: { prefix: null, asns: [] } }));
    search('198.51.100.7');
    expect(await screen.findByText('Not announced')).toBeTruthy();
  });

  it('says when a holder is hidden and when no abuse contact is listed', async () => {
    service.whoisLookup.mockResolvedValue(report({
      query: 'example.com', kind: 'domain', holder: null, holderHidden: true, registrar: 'Registrar Inc.', abuse: [], origin: null,
    }));
    render(<WhoisPane paneId="wh-1" active />);
    search('example.com');
    expect(await screen.findByText('Not published')).toBeTruthy();
    expect(screen.getByText('Not listed')).toBeTruthy();
    expect(screen.queryByText('Announced by')).toBeNull();
  });

  it('opens the raw reply when nothing in it could be read', async () => {
    service.whoisLookup.mockResolvedValue(report({
      query: 'example.de', kind: 'domain', holder: null, network: null, range: null, cidrs: [], abuse: [], origin: null,
      raw: [{ source: 'whois.example.net', text: 'Status: connect' }],
    }));
    const { container } = render(<WhoisPane paneId="wh-1" active />);
    search('example.de');
    expect(await screen.findByText('Status: connect')).toBeTruthy();
    expect(container.querySelector('details')?.open).toBe(true);
  });

  it('answers a private address and a missing name in a sentence', async () => {
    service.whoisLookup.mockResolvedValueOnce(report({ query: '192.168.1.10', special: 'private', found: false, raw: [] }));
    render(<WhoisPane paneId="wh-1" active />);
    search('192.168.1.10');
    expect(await screen.findByText(/^Private/)).toBeTruthy();
    service.whoisLookup.mockResolvedValueOnce(report({ query: 'nosuch.example.net', found: false }));
    search('nosuch.example.net');
    expect(await screen.findByText('Not registered')).toBeTruthy();
    expect(screen.queryByText('Example LLC')).toBeNull();
  });

  it('words an error code, naming the server', async () => {
    service.whoisLookup.mockRejectedValue('port43:whois.example.net');
    render(<WhoisPane paneId="wh-1" active />);
    search('example.jp');
    expect((await screen.findByRole('alert')).textContent).toContain('whois.example.net');
    expect(screen.getByRole('alert').textContent).toContain('43');
  });

  it('gets the answer of a lookup that was running when the pane was hidden', async () => {
    let answer!: (r: WhoisReport) => void;
    service.whoisLookup.mockReturnValue(new Promise((res) => { answer = res; }));
    const first = render(<WhoisPane paneId="wh-1" active />);
    search('198.51.100.7');
    expect(screen.getByRole('button', { name: 'Searching…' })).toHaveProperty('disabled', true);
    first.unmount();
    await act(async () => answer(report()));
    render(<WhoisPane paneId="wh-1" active />);
    await waitFor(() => expect(screen.getByText('Example LLC')).toBeTruthy());
    expect(service.whoisLookup).toHaveBeenCalledTimes(1);
  });
});

describe('whoisFormat', () => {
  it('splits an error code at the first colon only', () => {
    expect(parseWhoisError('invalid_query')).toEqual({ kind: 'invalid_query', server: '' });
    expect(parseWhoisError('unreachable:a:b')).toEqual({ kind: 'unreachable', server: 'a:b' });
  });

  it('writes year-first dates as YYYY-MM-DD and leaves the others', () => {
    expect(dayOf('2028-09-14T04:00:00Z')).toBe('2028-09-14');
    expect(dayOf('2027-02-28')).toBe('2027-02-28');
    expect(dayOf('2027/02/28')).toBe('2027-02-28');
    expect(dayOf('2026/03/01 01:05:03 (JST)')).toBe('2026-03-01');
    expect(dayOf('28/02/2027')).toBe('28/02/2027');
    expect(dayOf('2027/02/281')).toBe('2027/02/281');
    expect(dayOf('2027. 02. 28.')).toBe('2027. 02. 28.');
    expect(dayOf(null)).toBeNull();
  });
});
