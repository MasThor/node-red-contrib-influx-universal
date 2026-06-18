import { InfluxDriver, ConnectionConfig } from '../types';
import { V1Driver } from './v1/V1Driver';
import { V2Driver } from './v2/V2Driver';
import { V3Driver } from './v3/V3Driver';

export function createDriver(config: ConnectionConfig): InfluxDriver {
  switch (config.version) {
    case 1:
      return new V1Driver();
    case 2:
      return new V2Driver();
    case 3:
      return new V3Driver();
    default:
      throw new Error(`Unsupported connection version: ${config.version}`);
  }
}
export { V1Driver, V2Driver, V3Driver };
