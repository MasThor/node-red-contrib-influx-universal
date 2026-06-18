import * as crypto from 'crypto';
import { ConnectionConfig } from '../types';

export interface ExportedConfig {
  version: string;
  schemaVersion: string;
  exportedAt: string;
  checksum: string;
  config: Partial<ConnectionConfig>;
}

export class MigrationService {
  private static readonly ENCRYPTION_KEY = crypto.scryptSync('influx-universal-key-salt-2026', 'salt', 32);
  private static readonly IV_LENGTH = 16;

  /**
   * Import config from legacy node-red-contrib-influxdb settings
   */
  public static importFromLegacy(legacyConfig: any): ConnectionConfig {
    if (!legacyConfig || typeof legacyConfig !== 'object') {
      throw new Error('Invalid legacy configuration format');
    }

    const config: ConnectionConfig = {
      version: 2, // default fallback
      url: '',
      auth: {
        type: 'none',
      },
      tls: {
        enabled: false,
        rejectUnauthorized: true,
      },
      timeout: 5000,
      keepAlive: true,
    };

    // If it looks like v1 (uses hostname, port, database)
    if (legacyConfig.hostname || legacyConfig.port || legacyConfig.database) {
      config.version = 1;
      const proto = legacyConfig.ssl ? 'https' : 'http';
      const host = legacyConfig.hostname || 'localhost';
      const port = legacyConfig.port || 8086;
      config.url = `${proto}://${host}:${port}`;
      config.auth.database = legacyConfig.database || '';
      
      if (legacyConfig.username || legacyConfig.password) {
        config.auth.type = 'basic';
        config.auth.username = legacyConfig.username || '';
        config.auth.password = legacyConfig.password || '';
      }
    } else if (legacyConfig.url) {
      // Looks like v2 (uses url, token, org, bucket)
      config.version = 2;
      config.url = legacyConfig.url;
      config.auth.org = legacyConfig.org || '';
      config.auth.bucket = legacyConfig.bucket || '';
      if (legacyConfig.token) {
        config.auth.type = 'token';
        config.auth.token = legacyConfig.token;
      }
    }

    return config;
  }

  /**
   * Exports connection configuration, stripping out credentials/secrets.
   */
  public static exportConfig(
    config: ConnectionConfig,
    format: 'json' | 'encrypted' = 'json',
    passphrase?: string
  ): string {
    // Strip credentials
    const cleanConfig: Partial<ConnectionConfig> = {
      version: config.version,
      url: config.url,
      auth: {
        type: config.auth.type,
        org: config.auth.org,
        bucket: config.auth.bucket,
        database: config.auth.database,
      },
      tls: {
        enabled: config.tls.enabled,
        rejectUnauthorized: config.tls.rejectUnauthorized,
      },
      timeout: config.timeout,
      keepAlive: config.keepAlive,
    };

    const payloadStr = JSON.stringify(cleanConfig);
    const checksum = crypto.createHash('sha256').update(payloadStr).digest('hex');

    const exportObj: ExportedConfig = {
      version: '2.0.0',
      schemaVersion: '1',
      exportedAt: new Date().toISOString(),
      checksum,
      config: cleanConfig,
    };

    const jsonStr = JSON.stringify(exportObj, null, 2);

    if (format === 'encrypted') {
      return this.encrypt(jsonStr, passphrase);
    }

    return jsonStr;
  }

  /**
   * Imports configuration, validating integrity checksum and schema.
   */
  public static importConfig(
    data: string,
    format: 'json' | 'encrypted' = 'json',
    passphrase?: string
  ): ConnectionConfig {
    let rawStr = data;

    if (format === 'encrypted') {
      rawStr = this.decrypt(data, passphrase);
    }

    const parsed: ExportedConfig = JSON.parse(rawStr);

    if (!parsed.version || !parsed.config || !parsed.checksum) {
      throw new Error('Invalid exported configuration format');
    }

    // Verify checksum
    const payloadStr = JSON.stringify(parsed.config);
    const expectedChecksum = crypto.createHash('sha256').update(payloadStr).digest('hex');

    if (expectedChecksum !== parsed.checksum) {
      throw new Error('Configuration checksum mismatch (data is corrupted or tampered)');
    }

    // Restore into full ConnectionConfig with defaults for missing parts
    const config = parsed.config;
    return {
      version: config.version || 2,
      url: config.url || '',
      auth: {
        type: config.auth?.type || 'none',
        org: config.auth?.org,
        bucket: config.auth?.bucket,
        database: config.auth?.database,
      },
      tls: {
        enabled: config.tls?.enabled || false,
        rejectUnauthorized: config.tls?.rejectUnauthorized !== false,
      },
      timeout: config.timeout || 5000,
      keepAlive: config.keepAlive !== false,
    };
  }

  private static encrypt(text: string, passphrase?: string): string {
    const key = passphrase
      ? crypto.scryptSync(passphrase, 'salt', 32)
      : this.ENCRYPTION_KEY;
    const iv = crypto.randomBytes(this.IV_LENGTH);
    const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
    let encrypted = cipher.update(text, 'utf8', 'hex');
    encrypted += cipher.final('hex');
    return `${iv.toString('hex')}:${encrypted}`;
  }

  private static decrypt(encryptedText: string, passphrase?: string): string {
    const parts = encryptedText.split(':');
    if (parts.length !== 2) {
      throw new Error('Invalid encrypted format');
    }

    const iv = Buffer.from(parts[0], 'hex');
    const encrypted = parts[1];
    const key = passphrase
      ? crypto.scryptSync(passphrase, 'salt', 32)
      : this.ENCRYPTION_KEY;

    const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
    let decrypted = decipher.update(encrypted, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
  }
}
