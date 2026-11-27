import { z } from 'zod';

const riskLevel = z.enum(['green', 'yellow', 'orange', 'red']);
const bandSchema = z
  .object({
    below: z.number().finite().optional(),
    atLeast: z.number().finite().optional(),
    points: z.number().finite().min(0),
  })
  .strict();
const factorSchema = z
  .object({
    max: z.number().finite().positive(),
    bands: z.array(bandSchema).min(1).optional(),
    criticalAt: z.number().finite().optional(),
    criticalFloor: riskLevel.optional(),
    offshoreFactor: z.number().finite().positive().optional(),
    offshoreFlagAt: z.number().finite().nonnegative().optional(),
    onshoreAngleDeg: z.number().finite().min(0).max(180).optional(),
    offshoreAngleDeg: z.number().finite().min(0).max(180).optional(),
    periodLongSeconds: z.number().finite().positive().optional(),
    longPeriodMultiplier: z.number().finite().positive().optional(),
    thunderstormCodes: z.array(z.number().int()).optional(),
    stormCodes: z.array(z.number().int()).optional(),
    thunderstormFloor: riskLevel.optional(),
    stormFloor: riskLevel.optional(),
    uvBands: z.array(bandSchema).optional(),
    heatBands: z.array(bandSchema).optional(),
  })
  .strict();

export const riskConfigSchema = z
  .object({
    version: z.number().int().positive().optional(),
    levels: z
      .array(
        z
          .object({
            level: riskLevel,
            min: z.number().int().min(0).max(100),
            max: z.number().int().min(0).max(100),
          })
          .strict(),
      )
      .length(4),
    missing: z
      .object({
        unknownAt: z.number().int().positive(),
        confidenceFloor: z.number().finite().min(0).max(1),
        confidenceFactorCount: z.number().int().positive(),
      })
      .strict(),
    daylight: z
      .object({
        startHour: z.number().int().min(0).max(23),
        endHour: z.number().int().min(0).max(23),
      })
      .strict(),
    alerting: z
      .object({
        cooldownMinutes: z.number().int().positive(),
        hysteresisCycles: z.number().int().positive(),
      })
      .strict(),
    factors: z
      .object({
        waveHeight: factorSchema,
        waveSteepness: factorSchema,
        wind: factorSchema,
        current: factorSchema,
        swell: factorSchema,
        visibility: factorSchema,
        storm: factorSchema,
        heatUv: factorSchema,
      })
      .strict(),
    modifiers: z
      .object({
        noLifeguard: z.number().finite().nonnegative(),
        afterLifeguardHours: z.number().finite().nonnegative(),
        afterDark: z.number().finite().nonnegative(),
      })
      .strict(),
    ripCurrent: z
      .object({
        onshoreAngleDeg: z.number().finite().min(0).max(180),
        minimumWaveHeight: z.number().finite().nonnegative(),
        minimumWavePeriod: z.number().finite().nonnegative(),
        minimumCurrentVelocity: z.number().finite().nonnegative(),
        minimumWindSpeed: z.number().finite().nonnegative(),
        minimumSignals: z.number().int().min(1).max(4),
      })
      .strict(),
  })
  .strict()
  .superRefine((config, context) => {
    const expectedLevels = ['green', 'yellow', 'orange', 'red'];
    const levels = [...config.levels].sort((first, second) => first.min - second.min);
    if (new Set(levels.map((item) => item.level)).size !== expectedLevels.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['levels'],
        message: 'Risk levels must be unique',
      });
    }
    if (
      levels[0]?.min !== 0 ||
      levels.at(-1)?.max !== 100 ||
      levels.some(
        (level, index) =>
          level.min > level.max ||
          level.level !== expectedLevels[index] ||
          (index > 0 && level.min !== levels[index - 1].max + 1),
      )
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['levels'],
        message: 'Risk levels must cover 0-100 in green/yellow/orange/red order without gaps',
      });
    }
    for (const [factorName, factor] of Object.entries(config.factors)) {
      for (const band of [
        ...(factor.bands || []),
        ...(factor.uvBands || []),
        ...(factor.heatBands || []),
      ]) {
        if (band.points > factor.max) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['factors', factorName],
            message: 'Factor band points cannot exceed the factor maximum',
          });
        }
      }
    }
  });
