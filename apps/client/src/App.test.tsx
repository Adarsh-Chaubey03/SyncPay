import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import App from './App';

describe('App', () => {
  beforeEach(() => {
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  });

  it('renders the offline payment interface', () => {
    render(<App />);
    expect(screen.getByRole('heading', { name: 'SyncPay' })).toBeInTheDocument();
    expect(screen.getByText(/creates payment instructions/i)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Offline packet queue' })).toBeInTheDocument();
    expect(screen.getByText('Recipient Account ID')).toBeInTheDocument();
    expect(screen.getByText(/this device is not transmission-ready/i)).toBeInTheDocument();
  });
});
