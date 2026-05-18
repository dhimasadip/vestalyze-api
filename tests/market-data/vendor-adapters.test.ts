import { describe, expect, it } from 'vitest';
import { KseiAdapter } from '../../src/services/market-data/ksei-adapter';
import { RtiAdapter } from '../../src/services/market-data/rti-adapter';

const opts = { endpoint: 'https://example.test', apiKey: 'k' };

describe('KseiAdapter scaffold', () => {
  it('exposes name="ksei"', () => {
    expect(new KseiAdapter(opts).name).toBe('ksei');
  });

  it('throws on missing endpoint', () => {
    expect(() => new KseiAdapter({ endpoint: '', apiKey: 'k' })).toThrowError(/endpoint/);
  });

  it('throws on missing apiKey', () => {
    expect(() => new KseiAdapter({ endpoint: 'https://e', apiKey: '' })).toThrowError(/apiKey/);
  });

  it('fetchQuote rejects with a labelled "awaiting vendor contract" error', async () => {
    const adapter = new KseiAdapter(opts);
    await expect(adapter.fetchQuote('BBCA')).rejects.toThrowError(/vendor contract/);
  });

  it('subscribeStream throws synchronously', () => {
    const adapter = new KseiAdapter(opts);
    expect(() => adapter.subscribeStream(['BBCA'], () => undefined)).toThrowError(
      /vendor contract/,
    );
  });
});

describe('RtiAdapter scaffold', () => {
  it('exposes name="rti"', () => {
    expect(new RtiAdapter(opts).name).toBe('rti');
  });

  it('throws on missing endpoint', () => {
    expect(() => new RtiAdapter({ endpoint: '', apiKey: 'k' })).toThrowError(/endpoint/);
  });

  it('fetchOhlcv rejects with a labelled "awaiting vendor contract" error', async () => {
    const adapter = new RtiAdapter(opts);
    await expect(adapter.fetchOhlcv('BBCA', new Date(0), new Date())).rejects.toThrowError(
      /vendor contract/,
    );
  });
});
