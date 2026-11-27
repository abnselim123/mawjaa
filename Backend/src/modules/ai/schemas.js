import { z } from 'zod';

function isTwoSentences(value) {
  return (
    value
      .trim()
      .split(/[.!?؟。]+/)
      .map((sentence) => sentence.trim())
      .filter(Boolean).length === 2
  );
}

const plainSentencePair = z.string().min(8).max(800).refine(isTwoSentences);

export const adviceOutputSchema = z
  .object({
    summary_ar: plainSentencePair,
    summary_en: plainSentencePair,
    advice: z
      .array(
        z
          .object({
            ar: z.string().min(5).max(500),
            en: z.string().min(5).max(500),
          })
          .strict(),
      )
      .min(1)
      .max(8),
  })
  .strict();

export const briefNarrativeSchema = z
  .object({
    narrative_ar: z.string().min(8).max(1500),
    narrative_en: z.string().min(8).max(1500),
  })
  .strict();

export const userTypeSchema = z.enum([
  'family_with_kids',
  'swimmer',
  'diver_snorkeler',
  'fisherman',
  'kitesurfer',
]);

export const languageSchema = z.enum(['ar', 'en']);
