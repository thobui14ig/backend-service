import { HttpService } from '@nestjs/axios';
import { DataSource } from 'typeorm';
import { AppInfrastructureAdapter } from './app.infrastructure.adapter';

jest.mock('node-fetch', () => ({
  __esModule: true,
  default: jest.fn(),
}));

describe('AppInfrastructureAdapter', () => {
  const query = jest.fn().mockResolvedValue([]);
  const adapter = new AppInfrastructureAdapter(
    { query } as unknown as DataSource,
    {} as HttpService,
  );

  beforeEach(() => query.mockClear());

  it('binds user support fields as SQL parameters', async () => {
    const input = {
      full_name: "name'); DROP TABLE buyers; --",
      phone: '555-0100',
      address: 'test',
    };

    await adapter.insertUserSupport(input);

    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('VALUES ($1, $2, $3)'),
      [input.full_name, input.phone, input.address],
    );
  });

  it('binds the exported link identifier as a SQL parameter', async () => {
    await adapter.getExportLink(23);

    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('WHERE link_id = $1'),
      [23],
    );
  });

  it('includes proxy status counts grouped by proxy type in dashboard stats', async () => {
    const stats = {
      proxy: {
        active: 3,
        inactive: 2,
        byType: {
          '1': { active: 1, inactive: 1 },
          '2': { active: 1, inactive: 0 },
          '3': { active: 1, inactive: 1 },
        },
      },
    };
    query.mockResolvedValueOnce([{ data: stats }]);

    await expect(
      adapter.getDashboardStats({ userId: 1, isAdmin: true }, 'UTC'),
    ).resolves.toEqual(stats);

    const sql = query.mock.calls[0][0] as string;
    expect(sql).toContain("'byType'");
    expect(sql).toContain('GROUP BY "type"');
  });
});
