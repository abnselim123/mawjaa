import Anthropic from '@anthropic-ai/sdk';
import { env } from '../../config/env.js';
import { db } from '../../db/connection.js';
import { getBeachForecast } from '../ingestion/ingestion.service.js';
import { loadRiskConfig } from '../../config/riskWeights.js';
import { logger } from '../../utils/logger.js';
import { calculateRisk } from '../risk/riskEngine.js';
import { briefService } from './brief.service.js';
import { adviceCacheKey, getCachedAdvice, setCachedAdvice } from './adviceCache.js';
import { DailyTokenBudget } from './dailyTokenBudget.js';
import {
  adviceContainsDangerDowngrade,
  adviceContradictsRisk,
  adviceOmitsDataNotice,
  briefContainsDangerDowngrade,
  briefContradictsRanking,
  briefOmitsDataNotice,
} from './guards.js';
import { createAdviceFallback, createBriefFallback, DISCLAIMER } from './fallbacks.js';
import { buildAdvicePrompt, buildBriefPrompt, SYSTEM_PROMPT } from './prompts.js';
import { adviceOutputSchema, briefNarrativeSchema, userTypeSchema } from './schemas.js';

const MAX_OUTPUT_TOKENS = 700;

function currentHourRecord(hourly, now) {
  return (
    hourly.find((record) => new Date(record.time).getTime() >= now.getTime()) ||
    hourly.filter((record) => new Date(record.time).getTime() <= now.getTime()).at(-1) ||
    hourly[0] ||
    null
  );
}

function riskFromSnapshot(beach, stored, config, now) {
  const record = currentHourRecord(stored.hourly || [], now);
  if (!record) {
    return {
      score: null,
      level: 'unknown',
      factors: [],
      reasons_ar: ['بيانات التنبؤ غير متاحة حالياً.'],
      reasons_en: ['Forecast data is currently unavailable.'],
      missing: ['forecast'],
      confidence: 0,
      ripCurrent: {
        possible: false,
        estimated: true,
        reason_ar: 'لا توجد بيانات كافية لتقدير احتمال التيار الساحب.',
        reason_en: 'There is not enough data to estimate rip-current possibility.',
      },
      time: null,
    };
  }
  return calculateRisk(beach, record, record.time || now, config);
}

function estimateInputTokens(prompt) {
  return Math.ceil(prompt.length / 4) + MAX_OUTPUT_TOKENS;
}

export function resolveAdviceUserType(req) {
  if (req.body?.userType) return req.body.userType;

  const savedUserType =
    req.user?.role === 'citizen' ? userTypeSchema.safeParse(req.user.default_user_type) : null;
  return savedUserType?.success ? savedUserType.data : 'swimmer';
}

export class AiAdvisoryService {
  constructor({
    database = db,
    forecastLoader = getBeachForecast,
    riskConfigLoader = loadRiskConfig,
    briefs = briefService,
    apiKey = env.ANTHROPIC_API_KEY,
    model = env.CLAUDE_MODEL,
    timeoutMs = env.AI_REQUEST_TIMEOUT_MS,
    budget = new DailyTokenBudget({ limit: env.AI_DAILY_TOKEN_BUDGET }),
    clientFactory = (options) => new Anthropic(options),
    cacheGet = getCachedAdvice,
    cacheSet = setCachedAdvice,
    log = logger,
    now = () => new Date(),
  } = {}) {
    this.database = database;
    this.forecastLoader = forecastLoader;
    this.riskConfigLoader = riskConfigLoader;
    this.briefs = briefs;
    this.apiKey = apiKey;
    this.model = model;
    this.timeoutMs = timeoutMs;
    this.budget = budget;
    this.clientFactory = clientFactory;
    this.cacheGet = cacheGet;
    this.cacheSet = cacheSet;
    this.logger = log;
    this.now = now;
    this.client = null;
  }

  async loadBeachContext(beachSlug) {
    const [rows, config] = await Promise.all([
      this.database.execute(
        'SELECT id, slug, name_ar, name_en, sea, facing_direction_deg, has_lifeguard, lifeguard_hours_open, lifeguard_hours_close FROM beaches WHERE slug = ? AND is_active = 1 LIMIT 1',
        [beachSlug],
      ),
      this.riskConfigLoader(),
    ]);
    const beach = rows[0][0];
    if (!beach) return null;
    const snapshot = await this.forecastLoader(beach.id);
    const generatedAt = this.now().toISOString();
    const risk = riskFromSnapshot(
      { ...beach, has_lifeguard: Boolean(beach.has_lifeguard) },
      snapshot,
      config,
      new Date(generatedAt),
    );
    return {
      beach,
      snapshot,
      config,
      risk,
      generatedAt,
      stale: Boolean(snapshot.stale),
    };
  }

  async getAdvice({ beachSlug, userType, lang }) {
    const context = await this.loadBeachContext(beachSlug);
    if (!context) return null;

    const cacheKey = adviceCacheKey({
      beachId: context.beach.id,
      snapshotId: context.snapshot.snapshotId,
      userType,
      lang,
    });
    const cached = await this.cacheGet(cacheKey);
    if (cached) return cached;

    const adviceContext = {
      beach: {
        slug: context.beach.slug,
        name_ar: context.beach.name_ar,
        name_en: context.beach.name_en,
        sea: context.beach.sea,
      },
      userType,
      lang,
      risk: {
        score: context.risk.score,
        level: context.risk.level,
        reasons_ar: context.risk.reasons_ar,
        reasons_en: context.risk.reasons_en,
        missing: context.risk.missing,
        confidence: context.risk.confidence,
        ripCurrent: context.risk.ripCurrent,
        forecastTime: context.risk.time,
      },
      stale: context.stale,
      snapshotAgeSeconds: context.snapshot.snapshotAgeSeconds ?? null,
    };
    const prompt = buildAdvicePrompt(adviceContext);
    const generated = await this.generateJson({
      prompt,
      schema: adviceOutputSchema,
      guard: (result) =>
        adviceContainsDangerDowngrade(result, context.risk.level) ||
        adviceContradictsRisk(result, context.risk) ||
        adviceOmitsDataNotice(result, {
          stale: context.stale,
          missing: context.risk.missing,
        }),
    });
    const response = generated
      ? {
          ...generated,
          disclaimer: DISCLAIMER,
          generated_at: context.generatedAt,
          source: 'ai',
          stale: context.stale,
        }
      : createAdviceFallback({
          beach: { name_ar: context.beach.name_ar, name_en: context.beach.name_en },
          userType,
          risk: context.risk,
          stale: context.stale,
          generatedAt: context.generatedAt,
        });

    await this.cacheSet(cacheKey, response, 1800);
    return response;
  }

  async getBrief({ hours = 24, beachSlug = null, ranking: fixedRanking, stale: fixedStale } = {}) {
    const rankingResult = fixedRanking
      ? { ranking: fixedRanking, stale: Boolean(fixedStale) }
      : await this.briefs.getRanking(hours);
    const { ranking, stale } = rankingResult;
    const orderedRanking = beachSlug
      ? ranking.filter((item) => item.beach.slug === beachSlug)
      : ranking;
    if (beachSlug && orderedRanking.length === 0) return null;

    const generatedAt = this.now().toISOString();
    const briefContext = {
      hours,
      ranking: orderedRanking.map((item) => ({
        rank: item.rank,
        beach: item.beach,
        score: item.score,
        level: item.level,
        priorityScore: item.priorityScore,
        trend: item.trend,
        crowdLevel: item.crowdLevel,
        lifeguard: item.lifeguard,
        stale: item.stale,
        reasons_ar: item.reasons_ar,
        reasons_en: item.reasons_en,
      })),
    };
    const prompt = buildBriefPrompt(briefContext);
    const levels = orderedRanking.map((item) => item.level);
    const missing =
      orderedRanking.length === 0 ||
      orderedRanking.some((item) => item.level === 'unknown' || !Number.isFinite(item.score));
    const generated = await this.generateJson({
      prompt,
      schema: briefNarrativeSchema,
      guard: (result) =>
        briefContainsDangerDowngrade(result, levels) ||
        briefContradictsRanking(result, orderedRanking) ||
        briefOmitsDataNotice(result, { stale, missing }),
    });
    const fallback = createBriefFallback({
      ranking: orderedRanking,
      generatedAt,
      stale,
      missing,
      hours,
    });
    return {
      generated_at: generatedAt,
      hours,
      ranking: orderedRanking,
      narrative_ar: generated?.narrative_ar ?? fallback.narrative_ar,
      narrative_en: generated?.narrative_en ?? fallback.narrative_en,
      source: generated ? 'ai' : 'fallback',
      stale,
    };
  }

  async generateJson({ prompt, schema, guard }) {
    if (!this.apiKey) return null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const reservation = await this.budget.reserve(estimateInputTokens(prompt));
      if (!reservation) {
        this.logger?.info(
          { model: this.model },
          'AI token budget exhausted; using deterministic fallback',
        );
        return null;
      }

      let response;
      try {
        if (!this.client) {
          this.client = this.clientFactory({
            apiKey: this.apiKey,
            timeout: this.timeoutMs,
            maxRetries: 0,
          });
        }
        response = await this.client.messages.create(
          {
            model: this.model,
            max_tokens: MAX_OUTPUT_TOKENS,
            system: SYSTEM_PROMPT,
            messages: [{ role: 'user', content: prompt }],
          },
          { timeout: this.timeoutMs },
        );
      } catch (error) {
        await this.budget.release(reservation);
        this.logger?.warn(
          { model: this.model, errorType: error?.name, status: error?.status },
          'Claude request failed; using deterministic fallback',
        );
        return null;
      }

      const inputTokens = response.usage?.input_tokens || 0;
      const outputTokens = response.usage?.output_tokens || 0;
      await this.budget.settle(reservation, inputTokens + outputTokens);
      this.logger?.info(
        { model: this.model, inputTokens, outputTokens, totalTokens: inputTokens + outputTokens },
        'Claude advisory token usage',
      );

      const text = response.content?.find((item) => item.type === 'text')?.text || '';
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
      const result = schema.safeParse(parsed);
      if (result.success) {
        if (guard(result.data)) {
          this.logger?.warn({ model: this.model }, 'Claude output failed the safety guard');
          return null;
        }
        return result.data;
      }

      if (attempt === 1) {
        this.logger?.warn({ model: this.model }, 'Claude returned invalid advisory JSON twice');
      }
    }
    return null;
  }
}

export const aiAdvisoryService = new AiAdvisoryService();
