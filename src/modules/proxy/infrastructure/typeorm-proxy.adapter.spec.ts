import { DataSource, Repository } from 'typeorm';
import { ProxyEntity, ProxyStatus } from '../entities/proxy.entity';
import { TypeOrmProxyAdapter } from './typeorm-proxy.adapter';

describe('TypeOrmProxyAdapter', () => {
  const find = jest.fn().mockResolvedValue([]);
  const adapter = new TypeOrmProxyAdapter(
    { find } as unknown as Repository<ProxyEntity>,
    {} as DataSource,
  );

  beforeEach(() => find.mockClear());

  it.each([ProxyStatus.ACTIVE, ProxyStatus.IN_ACTIVE])(
    'filters proxies by %s status',
    async (status) => {
      await adapter.findAll({ isFbBlock: null, status });

      expect(find).toHaveBeenCalledWith({
        order: { id: 'DESC' },
        where: { status },
      });
    },
  );
});
