import { render, screen } from '@testing-library/react';
import App from './App';

describe('App', () => {
  it('renders the development foundation', () => {
    render(<App />);
    expect(screen.getByRole('heading', { name: 'SyncPay' })).toBeInTheDocument();
  });
});
