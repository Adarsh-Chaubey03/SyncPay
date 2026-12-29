import request from 'supertest';
import { createApp } from '../src/app.js';

describe('GET /health', () => {
  it('returns a successful service health response', async () => {
    const response = await request(createApp()).get('/health').expect(200);

    expect(response.body).toEqual({
      status: 'ok',
      service: 'syncpay-server',
      sharedPackage: '0.0.0',
    });
  });
});
