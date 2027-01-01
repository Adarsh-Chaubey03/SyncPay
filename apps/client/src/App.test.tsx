import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SimulatedDevice } from '@syncpay/shared';
import App from './App';

describe('App', () => {
  beforeEach(() => {
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('renders the offline payment and settlement workflow', () => {
    render(<App />);
    expect(screen.getByRole('heading', { name: 'SyncPay' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Create payment instruction' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Offline packet queue' })).toBeInTheDocument();
    expect(screen.getByLabelText('Recipient account')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Prepare sender device' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Flush bridges' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reset simulation' })).toBeInTheDocument();
  });

  it('registers a simulated mesh device and refreshes the visible topology', async () => {
    const devices: SimulatedDevice[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), 'http://localhost').pathname;
      if (path === '/api/mesh/state') {
        return new Response(JSON.stringify({ devices, packets: [] }), { status: 200 });
      }
      if (path === '/api/mesh/devices' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as {
          deviceId: string;
          role: SimulatedDevice['role'];
        };
        const device: SimulatedDevice = {
          ...body,
          availability: 'AVAILABLE',
          bridgeEnabled: body.role === 'BRIDGE',
          connectedPeerIds: [],
          createdAt: '2026-01-01T00:00:00.000Z',
          lastActivityAt: '2026-01-01T00:00:00.000Z',
        };
        devices.push(device);
        return new Response(JSON.stringify({ device }), { status: 201 });
      }
      throw new Error(`Unexpected request: ${path}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);

    fireEvent.click(await screen.findByRole('button', { name: 'Register simulated device' }));

    expect(await screen.findByText(/Simulated device registered/)).toBeInTheDocument();
    const deviceId = (screen.getByLabelText('Simulated device ID') as HTMLInputElement).value;
    expect(await screen.findByRole('listitem')).toHaveTextContent(
      `${deviceId} · RELAY · AVAILABLE`,
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/mesh/devices',
      expect.objectContaining({ method: 'POST' }),
    );
  });
});
