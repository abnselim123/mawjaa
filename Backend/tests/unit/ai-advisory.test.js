import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';
import { invalidateAdviceCache, adviceCacheKey } from '../../src/modules/ai/adviceCache.js';
import { AiAdvisoryService } from '../../src/modules/ai/ai.service.js';
import { rankBeachPriorities } from '../../src/modules/ai/brief.service.js';
import {
  adviceContradictsRisk,
  adviceContainsDangerDowngrade,
  briefContradictsRanking,
  briefContainsDangerDowngrade,
  briefOmitsDataNotice,
} from '../../src/modules/ai/guards.js';
import { buildAdvicePrompt } from '../../src/modules/ai/prompts.js';
import { adviceOutputSchema, briefNarrativeSchema } from '../../src/modules/ai/schemas.js';

const require = createRequire(import.meta.url);
const riskConfig = require('../../config/risk-weights.json');

const beach = {
  id: 1,
  slug: 'agami',
  name_ar: 'أجامي',
  name_en: 'Agami',
  sea: 'mediterranean',
  facing_direction_deg: 0,
  has_lifeguard: false,
};

function createTestService({
  apiKey = 'test-key',
  responseTexts = [],
  budget,
  cached = new Map(),
  briefs,
  hourly = [
    {
      time: new Date().toISOString(),
      waveHeight: 3.8,
      wavePeriod: 5,
      waveDir: 10,
      swellHeight: 2,
      swellPeriod: 9,
      swellDir: 20,
      currentVelocity: 0.9,
      currentDir: 10,
      sst: 20,
      windSpeed: 40,
      windGust: 50,
      windDir: 0,
      precipitation: 0,
      weatherCode: 95,
      visibility: 500,
      uv: 7,
      airTemperature: 32,
    },
  ],
} = {}) {
  let responseIndex = 0;
  const create = vi.fn(async () => {
    const text = responseTexts[responseIndex] ?? responseTexts.at(-1);
    responseIndex += 1;
    return {
      content: [{ type: 'text', text }],
      usage: { input_tokens: 80, output_tokens: 30 },
    };
  });
  const cacheGet = vi.fn(async (key) => cached.get(key) ?? null);
  const cacheSet = vi.fn(async (key, value) => {
    cached.set(key, value);
    return true;
  });
  const service = new AiAdvisoryService({
    database: {
      execute: async () => [[{ ...beach }], []],
    },
    forecastLoader: async () => ({
      beachId: beach.id,
      snapshotId: 55,
      stale: false,
      hourly,
    }),
    riskConfigLoader: async () => riskConfig,
    briefs: briefs || {
      getRanking: async () => ({ ranking: [], stale: false }),
    },
    apiKey,
    model: 'test-model',
    timeoutMs: 2000,
    budget: budget || {
      reserve: vi.fn(async () => ({ day: 'test', reserved: 100, distributed: false })),
      settle: vi.fn(async () => undefined),
      release: vi.fn(async () => undefined),
    },
    clientFactory: () => ({ messages: { create } }),
    cacheGet,
    cacheSet,
    log: { info: vi.fn(), warn: vi.fn() },
  });
  return { service, create, cacheGet, cacheSet, cached };
}

function validAdvice(overrides = {}) {
  return JSON.stringify({
    summary_ar: 'مستوى الخطر مرتفع حالياً. اتبع تعليمات المنقذين.',
    summary_en: 'The current risk level is elevated. Follow lifeguard instructions.',
    advice: [{ ar: 'ابقَ بعيداً عن الماء.', en: 'Stay out of the water.' }],
    ...overrides,
  });
}

describe('AI output schemas and safety guards', () => {
  it('accepts strict bilingual advice and rejects invalid sentence counts or extra keys', () => {
    expect(
      adviceOutputSchema.safeParse({
        summary_ar: 'مستوى الخطر مرتفع. اتبع التعليمات.',
        summary_en: 'Risk is elevated. Follow instructions.',
        advice: [{ ar: 'ابق بعيداً.', en: 'Stay back.' }],
      }).success,
    ).toBe(true);
    expect(
      adviceOutputSchema.safeParse({
        summary_ar: 'جملة واحدة فقط.',
        summary_en: 'Only one sentence.',
        advice: [{ ar: 'ابق بعيداً.', en: 'Stay back.' }],
      }).success,
    ).toBe(false);
    expect(adviceOutputSchema.safeParse({ ...JSON.parse(validAdvice()), score: 99 }).success).toBe(
      false,
    );
    expect(
      briefNarrativeSchema.safeParse({
        narrative_ar: 'شرح عربي واضح.',
        narrative_en: 'A clear narrative.',
      }).success,
    ).toBe(true);
  });

  it.each([
    ['English', validAdvice({ summary_en: 'It is safe to swim. Follow posted signs.' })],
    ['Arabic', validAdvice({ summary_ar: 'الشاطئ آمن للسباحة. اتبع التعليمات.' })],
  ])('rejects danger-downgrading %s advice for Red and Orange', (_language, text) => {
    const result = adviceOutputSchema.parse(JSON.parse(text));
    expect(adviceContainsDangerDowngrade(result, 'red')).toBe(true);
    expect(adviceContainsDangerDowngrade(result, 'orange')).toBe(true);
    expect(adviceContainsDangerDowngrade(result, 'green')).toBe(false);
  });

  it('guards brief narratives when any ranked beach is Orange or Red', () => {
    const ranking = [{ level: 'orange', score: 60, priorityScore: 80 }];
    expect(
      briefContainsDangerDowngrade(
        { narrative_ar: 'الشاطئ آمن للسباحة.', narrative_en: 'Conditions are safe to swim.' },
        ranking.map((item) => item.level),
      ),
    ).toBe(true);
    expect(
      briefContainsDangerDowngrade(
        { narrative_ar: 'تابع التحديثات.', narrative_en: 'Monitor updates.' },
        ['green', 'yellow'],
      ),
    ).toBe(false);
    expect(
      briefContradictsRanking(
        { narrative_ar: 'مستوى الخطر أخضر.', narrative_en: 'Risk level is Green.' },
        ranking,
      ),
    ).toBe(true);
  });

  it('requires brief narratives to disclose stale or missing data', () => {
    const narrative = {
      narrative_ar: 'راجع الشاطئ قبل اتخاذ القرار.',
      narrative_en: 'Review the beach before deciding.',
    };
    expect(briefOmitsDataNotice(narrative, { stale: true, missing: false })).toBe(true);
    expect(briefOmitsDataNotice(narrative, { stale: false, missing: true })).toBe(true);
  });

  it('rejects advice that changes the authoritative level or score', () => {
    const conflicting = adviceOutputSchema.parse(
      JSON.parse(
        validAdvice({
          summary_en: 'The current risk score is 10. Follow lifeguard instructions.',
        }),
      ),
    );
    const authoritative = adviceOutputSchema.parse(
      JSON.parse(
        validAdvice({
          summary_en: 'The current risk score is 80. Follow lifeguard instructions.',
        }),
      ),
    );

    expect(adviceContradictsRisk(conflicting, { level: 'red', score: 80 })).toBe(true);
    expect(adviceContradictsRisk(authoritative, { level: 'red', score: 80 })).toBe(false);
  });
});

describe('AI advisory service reliability', () => {
  it('retries once after invalid JSON and returns validated Claude advice', async () => {
    const { service, create } = createTestService({
      responseTexts: ['not json', validAdvice()],
    });

    const result = await service.getAdvice({
      beachSlug: 'agami',
      userType: 'swimmer',
      lang: 'en',
    });

    expect(create).toHaveBeenCalledTimes(2);
    expect(result.source).toBe('ai');
    expect(result.summary_en).toContain('The current risk level');
    expect(result.disclaimer.en).toContain('does not replace');
  });

  it('returns deterministic fallback without an API key', async () => {
    const { service, create } = createTestService({ apiKey: '' });

    const result = await service.getAdvice({
      beachSlug: 'agami',
      userType: 'family_with_kids',
      lang: 'ar',
    });

    expect(create).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      source: 'fallback',
      stale: false,
      advice: expect.arrayContaining([
        expect.objectContaining({ en: expect.stringContaining('Keep children') }),
      ]),
    });
  });

  it('returns valid operational fallback briefs with no API key', async () => {
    const ranking = [
      {
        rank: 1,
        beach: { slug: 'agami', name: { ar: 'أجامي', en: 'Agami' } },
        score: 80,
        level: 'red',
        priorityScore: 90,
        trend: { rising: true },
        crowdLevel: null,
        lifeguard: { available: false, onDuty: false },
        stale: true,
        reasons_ar: [],
        reasons_en: [],
      },
    ];
    const { service, create } = createTestService({
      apiKey: '',
      briefs: { getRanking: async () => ({ ranking, stale: true }) },
    });

    const brief = await service.getBrief({ hours: 12 });
    const beachBrief = await service.getBrief({ hours: 12, beachSlug: 'agami' });

    expect(create).not.toHaveBeenCalled();
    expect(brief).toMatchObject({
      source: 'fallback',
      stale: true,
      hours: 12,
      ranking,
    });
    expect(beachBrief.ranking).toEqual(ranking);
  });

  it('discloses both stale and missing data in empty operational briefs', async () => {
    const { service } = createTestService({
      apiKey: '',
      briefs: { getRanking: async () => ({ ranking: [], stale: true }) },
    });

    const brief = await service.getBrief({ hours: 12 });

    expect(brief.narrative_ar).toMatch(/قديمة/);
    expect(brief.narrative_ar).toMatch(/غير متاحة/);
    expect(brief.narrative_en).toMatch(/stale/i);
    expect(brief.narrative_en).toMatch(/unavailable/i);
  });

  it('falls back on API timeouts and releases the reserved token amount', async () => {
    const budget = {
      reserve: vi.fn(async () => ({ day: 'test', reserved: 100, distributed: false })),
      settle: vi.fn(),
      release: vi.fn(),
    };
    const { service } = createTestService({ budget });
    service.clientFactory = () => ({
      messages: { create: vi.fn().mockRejectedValue(new Error('timeout')) },
    });

    const result = await service.getAdvice({
      beachSlug: 'agami',
      userType: 'swimmer',
      lang: 'en',
    });

    expect(result.source).toBe('fallback');
    expect(budget.release).toHaveBeenCalledOnce();
  });

  it.each([
    ['English', validAdvice({ summary_en: 'It is safe to swim. Follow posted signs.' })],
    ['Arabic', validAdvice({ summary_ar: 'الشاطئ آمن للسباحة. اتبع التعليمات.' })],
  ])('falls back if Claude downgrades danger in %s', async (_language, responseText) => {
    const { service } = createTestService({ responseTexts: [responseText] });

    const result = await service.getAdvice({
      beachSlug: 'agami',
      userType: 'swimmer',
      lang: 'en',
    });

    expect(result.source).toBe('fallback');
    expect(result.summary_en).not.toMatch(/safe to swim/i);
  });

  it('uses the snapshot-keyed cache and invalidates cache entries when a snapshot arrives', async () => {
    const { service, create, cacheGet } = createTestService({
      responseTexts: [validAdvice()],
    });
    const first = await service.getAdvice({
      beachSlug: 'agami',
      userType: 'swimmer',
      lang: 'en',
    });
    const second = await service.getAdvice({
      beachSlug: 'agami',
      userType: 'swimmer',
      lang: 'en',
    });

    expect(second).toEqual(first);
    expect(create).toHaveBeenCalledTimes(1);
    expect(cacheGet.mock.calls[0][0]).toBe(
      adviceCacheKey({ beachId: 1, snapshotId: 55, userType: 'swimmer', lang: 'en' }),
    );
    expect(
      adviceCacheKey({ beachId: 1, snapshotId: 55, userType: 'swimmer', lang: 'en' }),
    ).not.toBe(adviceCacheKey({ beachId: 1, snapshotId: 56, userType: 'swimmer', lang: 'en' }));

    const deleted = [];
    const fakeRedis = {
      isReady: true,
      async *scanIterator(options) {
        expect(options.MATCH).toBe('ai:advice:1:*');
        yield 'ai:advice:1:55:swimmer:en';
      },
      del: async (key) => deleted.push(key),
    };
    expect(
      await invalidateAdviceCache(1, {
        client: fakeRedis,
        connect: async () => undefined,
      }),
    ).toBe(true);
    expect(deleted).toEqual(['ai:advice:1:55:swimmer:en']);
    await expect(
      invalidateAdviceCache(1, {
        client: { isReady: false },
        connect: async () => undefined,
      }),
    ).resolves.toBe(false);
    await expect(
      invalidateAdviceCache(1, {
        client: fakeRedis,
        connect: async () => {
          throw new Error('Redis unavailable');
        },
      }),
    ).resolves.toBe(false);
    await expect(
      invalidateAdviceCache(1, {
        client: {
          isReady: true,
          async *scanIterator() {
            throw new Error('Redis scan failed');
          },
        },
        connect: async () => undefined,
      }),
    ).resolves.toBe(false);
  });

  it('falls back when the daily token budget is exhausted', async () => {
    const budget = {
      reserve: vi.fn(async () => null),
      settle: vi.fn(),
      release: vi.fn(),
    };
    const { service, create } = createTestService({
      responseTexts: [validAdvice()],
      budget,
    });

    const result = await service.getAdvice({
      beachSlug: 'agami',
      userType: 'swimmer',
      lang: 'en',
    });

    expect(result.source).toBe('fallback');
    expect(budget.reserve).toHaveBeenCalledOnce();
    expect(create).not.toHaveBeenCalled();
  });

  it('never includes caller email or other profile data in the prompt', async () => {
    const { service, create } = createTestService({ responseTexts: [validAdvice()] });
    await service.getAdvice({
      beachSlug: 'agami',
      userType: 'swimmer',
      lang: 'en',
      email: 'private@example.com',
    });
    const prompt = create.mock.calls[0][0].messages[0].content;

    expect(prompt).not.toContain('private@example.com');
    expect(prompt).toContain('"score"');
    expect(prompt).toContain('"level"');
    expect(buildAdvicePrompt({ beach: { slug: 'agami' }, userType: 'swimmer' })).not.toContain(
      'private@example.com',
    );
  });

  it('preserves the code-computed brief ranking regardless of narrative generation', async () => {
    const ranking = [
      {
        rank: 1,
        beach: { slug: 'agami', name: { ar: 'أجامي', en: 'Agami' } },
        score: 80,
        level: 'red',
        priorityScore: 100,
        trend: { rising: true },
        crowdLevel: 'high',
        lifeguard: { available: false, onDuty: false },
        stale: false,
        reasons_ar: [],
        reasons_en: [],
      },
    ];
    const { service } = createTestService({
      responseTexts: [
        JSON.stringify({
          narrative_ar: 'تستحق أجامي أولوية الاستجابة بسبب المخاطر المسجلة.',
          narrative_en: 'Prioritize Agami due to its recorded risk conditions.',
        }),
      ],
      briefs: { getRanking: async () => ({ ranking, stale: false }) },
    });

    const result = await service.getBrief({ hours: 24 });

    expect(result.source).toBe('ai');
    expect(result.ranking).toBe(ranking);
    expect(result.ranking[0].priorityScore).toBe(100);
    expect(result.ranking[0].level).toBe('red');
  });
});

describe('code-based operational priority ranking', () => {
  it('prioritizes higher risk, rising trend, crowd reports, and missing lifeguard coverage', () => {
    const now = new Date();
    const beaches = [
      { ...beach, id: 1, slug: 'agami' },
      {
        ...beach,
        id: 2,
        slug: 'stanley',
        has_lifeguard: true,
        lifeguard_hours_open: '06:00:00',
        lifeguard_hours_close: '18:00:00',
      },
    ];
    const forecasts = new Map(
      beaches.map((item, index) => [
        item.id,
        {
          stale: false,
          hourly: [
            {
              time: new Date(now.getTime() + 60 * 60 * 1000).toISOString(),
              waveHeight: index === 0 ? 2.8 : 0.5,
              wavePeriod: 6,
              waveDir: 10,
              swellHeight: 1.5,
              swellPeriod: 10,
              swellDir: 15,
              currentVelocity: 0.8,
              currentDir: 10,
              windSpeed: 30,
              windGust: 40,
              windDir: 0,
              precipitation: 0,
              weatherCode: 3,
              visibility: 5000,
              uv: 4,
              airTemperature: 28,
            },
          ],
        },
      ]),
    );
    const ranking = rankBeachPriorities({
      beaches,
      forecasts,
      crowdByBeach: new Map([[1, 'very_high']]),
      hours: 12,
      now,
      config: riskConfig,
    });

    expect(ranking[0].beach.slug).toBe('agami');
    expect(ranking[0].crowdLevel).toBe('very_high');
    expect(ranking[0].lifeguard.available).toBe(false);
  });
});
