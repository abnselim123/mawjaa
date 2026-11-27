import bcrypt from 'bcryptjs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const riskConfig = require('../../../config/risk-weights.json');

export async function seed(knex) {
  const beaches = [
    // VERIFY: public coordinates, local shoreline and coast-facing direction.
    ['agami', 'أجامي', 'Agami', 'mediterranean', 'الإسكندرية', 'Alexandria', 31.0936, 29.7681, 0],
    [
      'stanley',
      'ستانلي',
      'Stanley',
      'mediterranean',
      'الإسكندرية',
      'Alexandria',
      31.2363,
      29.9437,
      0,
    ],
    [
      'miami-alexandria',
      'ميامي',
      'Miami',
      'mediterranean',
      'الإسكندرية',
      'Alexandria',
      31.2738,
      30.0034,
      0,
    ],
    [
      'montaza',
      'منتزه',
      'Montaza',
      'mediterranean',
      'الإسكندرية',
      'Alexandria',
      31.2885,
      30.0184,
      15,
    ],
    [
      'marsa-matrouh',
      'مرسى مطروح',
      'Marsa Matrouh',
      'mediterranean',
      'مطروح',
      'Matrouh',
      31.3543,
      27.2453,
      15,
    ],
    [
      'sidi-abdel-rahman',
      'سيدي عبد الرحمن',
      'Sidi Abdel Rahman',
      'mediterranean',
      'مطروح',
      'Matrouh',
      30.982,
      28.7667,
      15,
    ],
    [
      'hacienda-bay',
      'ممرات هداشيندا باي',
      'Hacienda Bay',
      'mediterranean',
      'مطروح',
      'Matrouh',
      30.9813,
      28.7391,
      15,
    ],
    ['marina', 'مارينا', 'Marina', 'mediterranean', 'مطروح', 'Matrouh', 31.0205, 28.6748, 15],
    ['gamasa', 'جمصة', 'Gamasa', 'mediterranean', 'الدقهلية', 'Dakahlia', 31.4425, 31.5424, 15],
    ['damietta', 'دمياط', 'Damietta', 'mediterranean', 'دمياط', 'Damietta', 31.5, 31.82, 15],
    [
      'port-said',
      'بورسعيد',
      'Port Said',
      'mediterranean',
      'بورسعيد',
      'Port Said',
      31.2653,
      32.3019,
      10,
    ],
    [
      'arish',
      'العريش',
      'El Arish',
      'mediterranean',
      'شمال سيناء',
      'North Sinai',
      31.1315,
      33.7996,
      25,
    ],

    [
      'hurghada-marina',
      'مرسى الغردقة',
      'Hurghada Marina',
      'red_sea',
      'البحر الأحمر',
      'Red Sea',
      27.2579,
      33.8116,
      90,
    ],
    [
      'sahl-hasheesh',
      'سهل حشيش',
      'Sahl Hasheesh',
      'red_sea',
      'البحر الأحمر',
      'Red Sea',
      27.0332,
      33.8752,
      90,
    ],
    ['el-gouna', 'الجونة', 'El Gouna', 'red_sea', 'البحر الأحمر', 'Red Sea', 27.3948, 33.6792, 90],
    ['safaga', 'سفاجا', 'Safaga', 'red_sea', 'البحر الأحمر', 'Red Sea', 26.7416, 33.9379, 90],
    [
      'marsa-alam',
      'مرسى علم',
      'Marsa Alam',
      'red_sea',
      'البحر الأحمر',
      'Red Sea',
      25.0712,
      34.8947,
      90,
    ],
    [
      'abu-dabbab',
      'أبو دباب',
      'Abu Dabbab',
      'red_sea',
      'البحر الأحمر',
      'Red Sea',
      25.3407,
      34.7542,
      90,
    ],
    [
      'sharm-el-sheikh',
      'شرم الشيخ',
      'Sharm El-Sheikh',
      'red_sea',
      'جنوب سيناء',
      'South Sinai',
      27.9158,
      34.33,
      60,
    ],
    [
      'dahab-red-sea',
      'دهب',
      'Dahab',
      'gulf_aqaba',
      'جنوب سيناء',
      'South Sinai',
      28.5094,
      34.5149,
      120,
    ],
    [
      'marsa-shagra',
      'مرسى شجرة',
      'Marsa Shagra',
      'red_sea',
      'البحر الأحمر',
      'Red Sea',
      25.3896,
      34.7336,
      90,
    ],

    ['ain-sokhna', 'عين السخنة', 'Ain Sokhna', 'gulf_suez', 'السويس', 'Suez', 29.592, 32.3356, 90],
    [
      'ras-sedr',
      'رأس سدر',
      'Ras Sedr',
      'gulf_suez',
      'جنوب سيناء',
      'South Sinai',
      29.5906,
      32.7153,
      90,
    ],

    [
      'nuweiba',
      'نويبع',
      'Nuweiba',
      'gulf_aqaba',
      'جنوب سيناء',
      'South Sinai',
      29.0374,
      34.6747,
      120,
    ],
    ['taba', 'طابا', 'Taba', 'gulf_aqaba', 'جنوب سيناء', 'South Sinai', 29.4911, 34.8958, 120],
    [
      'ras-shitan',
      'رأس شيطان',
      'Ras Shitan',
      'gulf_aqaba',
      'جنوب سيناء',
      'South Sinai',
      29.1649,
      34.8111,
      120,
    ],
    [
      'taba-heights',
      'تلال طابا',
      'Taba Heights',
      'gulf_aqaba',
      'جنوب سيناء',
      'South Sinai',
      29.4316,
      34.9058,
      120,
    ],
  ];

  await knex.transaction(async (trx) => {
    for (const [
      slug,
      nameAr,
      nameEn,
      sea,
      governorateAr,
      governorateEn,
      lat,
      lng,
      facing,
    ] of beaches) {
      await trx('beaches')
        .insert({
          slug,
          name_ar: nameAr,
          name_en: nameEn,
          sea,
          governorate_ar: governorateAr,
          governorate_en: governorateEn,
          lat,
          lng,
          facing_direction_deg: facing,
          is_active: true,
          has_lifeguard: false,
        })
        .onConflict('slug')
        .merge({
          name_ar: nameAr,
          name_en: nameEn,
          sea,
          governorate_ar: governorateAr,
          governorate_en: governorateEn,
          lat,
          lng,
          facing_direction_deg: facing,
        });
    }

    await trx('risk_config')
      .insert({
        version: 1,
        config: JSON.stringify(riskConfig),
        is_active: true,
      })
      .onConflict('version')
      .merge({ config: JSON.stringify(riskConfig) });

    const email = process.env.ADMIN_EMAIL?.trim();
    const password = process.env.ADMIN_PASSWORD;
    if (email && password) {
      if (password.length < 12) throw new Error('ADMIN_PASSWORD must be at least 12 characters');
      const existing = await trx('users').select('id', 'password_hash').where({ email }).first();
      if (existing) {
        const passwordChanged = !(await bcrypt.compare(password, existing.password_hash));
        await trx('users')
          .where({ id: existing.id })
          .update({
            ...(passwordChanged ? { password_hash: await bcrypt.hash(password, 12) } : {}),
            role: 'admin',
            is_active: true,
            display_name: email.split('@')[0],
            preferred_lang: 'ar',
            default_user_type: 'swimmer',
            email_verified_at: trx.fn.now(),
          });
      } else {
        await trx('users').insert({
          email,
          password_hash: await bcrypt.hash(password, 12),
          role: 'admin',
          is_active: true,
          display_name: email.split('@')[0],
          preferred_lang: 'ar',
          default_user_type: 'swimmer',
          email_verified_at: trx.fn.now(),
        });
      }
    }
  });
}
