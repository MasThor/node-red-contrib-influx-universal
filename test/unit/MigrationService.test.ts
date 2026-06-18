import { MigrationService } from '../../src/migration/MigrationService';
import { ConnectionConfig } from '../../src/types';

describe('MigrationService', () => {
  it('should translate legacy v1 configs correctly', () => {
    const legacy = {
      hostname: 'influx.local',
      port: 8086,
      database: 'sensors_db',
      ssl: true,
      username: 'admin',
      password: 'secretpassword',
    };

    const config = MigrationService.importFromLegacy(legacy);
    expect(config.version).toBe(1);
    expect(config.url).toBe('https://influx.local:8086');
    expect(config.auth.database).toBe('sensors_db');
    expect(config.auth.type).toBe('basic');
    expect(config.auth.username).toBe('admin');
    expect(config.auth.password).toBe('secretpassword');
  });

  it('should translate legacy v2 configs correctly', () => {
    const legacy = {
      url: 'http://influx2.local:8086',
      org: 'org1',
      bucket: 'bucket1',
      token: 'someapi-token',
    };

    const config = MigrationService.importFromLegacy(legacy);
    expect(config.version).toBe(2);
    expect(config.url).toBe('http://influx2.local:8086');
    expect(config.auth.org).toBe('org1');
    expect(config.auth.bucket).toBe('bucket1');
    expect(config.auth.type).toBe('token');
    expect(config.auth.token).toBe('someapi-token');
  });

  it('should export config without credentials', () => {
    const config: ConnectionConfig = {
      version: 2,
      url: 'http://localhost:8086',
      auth: {
        type: 'token',
        token: 'secret-token-123',
        org: 'test-org',
        bucket: 'test-bucket',
      },
      tls: {
        enabled: true,
        rejectUnauthorized: true,
      },
      timeout: 3000,
      keepAlive: true,
    };

    const exportedStr = MigrationService.exportConfig(config, 'json');
    const exported = JSON.parse(exportedStr);

    expect(exported.config.url).toBe('http://localhost:8086');
    expect(exported.config.auth.org).toBe('test-org');
    expect(exported.config.auth.bucket).toBe('test-bucket');
    expect(exported.config.auth.token).toBeUndefined(); // Stripped!
  });

  it('should encrypt and decrypt config files', () => {
    const config: ConnectionConfig = {
      version: 2,
      url: 'http://localhost:8086',
      auth: {
        type: 'token',
        token: 'secret-token-123',
        org: 'test-org',
        bucket: 'test-bucket',
      },
      tls: {
        enabled: true,
        rejectUnauthorized: true,
      },
      timeout: 3000,
      keepAlive: true,
    };

    const encryptedStr = MigrationService.exportConfig(config, 'encrypted', 'mypassword');
    expect(encryptedStr).toContain(':');

    const imported = MigrationService.importConfig(encryptedStr, 'encrypted', 'mypassword');
    expect(imported.url).toBe('http://localhost:8086');
    expect(imported.auth.org).toBe('test-org');
    expect(imported.auth.token).toBeUndefined();
  });
});
