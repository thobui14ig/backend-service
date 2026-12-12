import { ProxyStatus } from './entities/proxy.entity';

export interface IGetProxy {
  isFbBlock: boolean | null,
  status: ProxyStatus | null,
}