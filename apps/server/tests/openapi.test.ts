import { execFileSync } from 'node:child_process';
import path from 'node:path';

const openApiPath = path.resolve(process.cwd(), '../../docs/openapi/openapi.yaml');
const validateDocument = [
  'import SwaggerParser from "@apidevtools/swagger-parser";',
  'const api = await SwaggerParser.validate(process.argv[1]);',
  'process.stdout.write([api.openapi, ...Object.keys(api.paths)].join("\\n"));',
].join('\n');

describe('OpenAPI contract', () => {
  it('documents implemented routes without advertising planned-only endpoints', () => {
    const output = execFileSync(
      process.execPath,
      ['--input-type=module', '-e', validateDocument, openApiPath],
      { encoding: 'utf8' },
    );
    const [version, ...paths] = output.trim().split('\n');

    expect(version).toBe('3.1.0');
    expect(paths).toEqual(
      expect.arrayContaining([
        '/api/crypto/rsa-public-key',
        '/api/payments/process',
        '/api/devices/register',
        '/api/mesh/devices',
        '/api/mesh/devices/{deviceId}',
        '/api/mesh/devices/{deviceId}/peers/{peerId}',
        '/api/mesh/packets/{packetId}/inject',
        '/api/mesh/gossip-rounds',
        '/api/mesh/state',
        '/api/mesh/bridges/{deviceId}/collect',
        '/api/demo/send',
        '/api/mesh/flush',
        '/api/mesh/reset',
        '/api/accounts',
        '/api/transactions',
        '/api/bridge/ingest',
        '/api/bridge/uploads',
        '/api/bridge/uploads/{uploadId}',
        '/api/status/instructions/{instructionId}',
        '/api/status/packets/{packetId}',
        '/health',
        '/health/live',
        '/health/ready',
      ]),
    );
    expect(paths).not.toEqual(
      expect.arrayContaining(['/api/auth/sessions', '/api/users', '/api/payments']),
    );
  });
});
