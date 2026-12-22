import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { CredentialSet } from '../../types/appTypes';

const sets = vi.hoisted(() => ({ current: [] as CredentialSet[] }));
vi.mock('../../hooks/useCredentialSets', () => ({ useCredentialSets: () => sets.current }));

import { HostSnmpFields } from './HostSnmpFields';
import { NO_SNMP_FORM } from '../../utils/hostSnmp';

const ON = { ...NO_SNMP_FORM, enabled: true };

beforeEach(() => {
  sets.current = [];
});

describe('HostSnmpFields', () => {
  it('shows nothing but the switch while SNMP is off', () => {
    const onChange = vi.fn();
    render(<HostSnmpFields value={NO_SNMP_FORM} onChange={onChange} />);
    expect(screen.queryByLabelText('Port')).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: 'SNMP' }));
    expect(onChange).toHaveBeenCalledWith(ON);
  });

  it('offers only credential sets that hold an SNMP login, and hides the own login for one', () => {
    sets.current = [
      { id: 'a', name: 'login-set', username: 'alice' },
      { id: 'b', name: 'snmp-set', snmp: { version: 'v3', username: 'alice' } },
    ];
    render(<HostSnmpFields value={{ ...ON, credentialId: 'b' }} onChange={() => {}} />);
    expect(screen.getByRole('option', { name: 'snmp-set' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: 'login-set' })).toBeNull();
    expect(screen.queryByLabelText('Community string')).toBeNull();
    // The set is v3, so the context name applies.
    expect(screen.getByLabelText('Context name')).toBeTruthy();
  });

  it('marks a port out of range', () => {
    render(<HostSnmpFields value={{ ...ON, port: '70000' }} onChange={() => {}} />);
    expect(screen.getByLabelText('Port').getAttribute('aria-invalid')).toBe('true');
  });
});
