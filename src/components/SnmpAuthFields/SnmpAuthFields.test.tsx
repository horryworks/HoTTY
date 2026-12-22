import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { SnmpAuthFields } from './SnmpAuthFields';

describe('SnmpAuthFields', () => {
  it('asks for a masked community on v2c and reports edits', () => {
    const onChange = vi.fn();
    render(<SnmpAuthFields value={{ version: 'v2c', community: 'x' }} onChange={onChange} />);
    const community = screen.getByLabelText('Community string');
    expect(community).toHaveProperty('type', 'password');
    expect(screen.queryByLabelText('User name')).toBeNull();
    fireEvent.change(community, { target: { value: 'ro-test' } });
    expect(onChange).toHaveBeenCalledWith({ version: 'v2c', community: 'ro-test' });
  });

  it('shows only the v3 passwords the security level uses', () => {
    const { rerender } = render(<SnmpAuthFields value={{ version: 'v3', securityLevel: 'authPriv' }} onChange={() => {}} />);
    expect(screen.getByLabelText('Auth password')).toBeTruthy();
    expect(screen.getByLabelText('Privacy password')).toBeTruthy();

    rerender(<SnmpAuthFields value={{ version: 'v3', securityLevel: 'authNoPriv' }} onChange={() => {}} />);
    expect(screen.getByLabelText('Auth password')).toBeTruthy();
    expect(screen.queryByLabelText('Privacy password')).toBeNull();

    rerender(<SnmpAuthFields value={{ version: 'v3', securityLevel: 'noAuthNoPriv' }} onChange={() => {}} />);
    expect(screen.queryByLabelText('Auth password')).toBeNull();
    expect(screen.getByText(/in the clear/)).toBeTruthy();
  });
});
