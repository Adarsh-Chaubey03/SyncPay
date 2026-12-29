import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import App from './App';

describe('App', () => {
  it('renders the development foundation', () => {
    render(<App />);
    expect(screen.getByRole('heading', { name: 'SyncPay' })).toBeInTheDocument();
  });
});
