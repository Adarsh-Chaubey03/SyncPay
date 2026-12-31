import { execFileSync } from 'node:child_process';
import path from 'node:path';

const openApiPath = path.resolve(process.cwd(), '../../docs/openapi/openapi.yaml');
const validateDocument = [
  'import SwaggerParser from "@apidevtools/swagger-parser";',
  'const api = await SwaggerParser.validate(process.argv[1]);',
  'process.stdout.write([api.openapi, ...Object.keys(api.paths)].join("\\n"));',
].join('\n');

describe('OpenAPI contract', () => {
  it('parses, validates, and exposes the required routes', () => {
    const output = execFileSync(
      process.execPath,
      ['--input-type=module', '-e', validateDocument, openApiPath],
      { encoding: 'utf8' },
    );
    const [version, ...paths] = output.trim().split('\n');

    expect(version).toBe('3.1.0');
    expect(paths).toEqual(
      expect.arrayContaining([
        '/api/auth/sessions',
        '/api/users',
        '/api/devices/register',
        '/api/mesh/devices',
        '/api/mesh/devices/{deviceId}',
        '/api/mesh/devices/{deviceId}/peers/{peerId}',
        '/api/mesh/packets/{packetId}/inject',
        '/api/mesh/gossip-rounds',
        '/api/mesh/state',
        '/api/mesh/bridges/{deviceId}/collect',
        '/api/accounts',
        '/api/payments',
        '/api/transactions',
        '/api/bridge/ingest',
        '/health/live',
        '/health/ready',
      ]),
    );
  });
});
