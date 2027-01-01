import { execFileSync } from 'node:child_process';
import path from 'node:path';

const openApiPath = path.resolve(process.cwd(), '../../docs/openapi/openapi.yaml');
const validateDocument = [
  'import SwaggerParser from "@apidevtools/swagger-parser";',
  'const api = await SwaggerParser.validate(process.argv[1]);',
  'process.stdout.write([api.openapi, ...Object.keys(api.paths).sort()].join("\\n"));',
].join('\n');

describe('OpenAPI contract', () => {
  it('documents exactly the implemented HTTP paths', () => {
    const output = execFileSync(
      process.execPath,
      ['--input-type=module', '-e', validateDocument, openApiPath],
      { encoding: 'utf8' },
    );
    const [version, ...paths] = output.trim().split('\n');

    expect(version).toBe('3.1.0');
    expect(paths).toEqual([
      '/api/accounts',
      '/api/accounts/{accountId}',
      '/api/bridge/ingest',
      '/api/bridge/uploads',
      '/api/bridge/uploads/{uploadId}',
      '/api/crypto/rsa-public-key',
      '/api/demo/send',
      '/api/devices/register',
      '/api/mesh/bridges/{deviceId}/collect',
      '/api/mesh/devices',
      '/api/mesh/devices/{deviceId}',
      '/api/mesh/devices/{deviceId}/peers/{peerId}',
      '/api/mesh/flush',
      '/api/mesh/gossip-rounds',
      '/api/mesh/packets/{packetId}/inject',
      '/api/mesh/reset',
      '/api/mesh/state',
      '/api/payments/process',
      '/api/transactions',
      '/health',
      '/health/live',
      '/health/ready',
    ]);
  });
});
