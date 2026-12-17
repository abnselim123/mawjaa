const beachCoordinates = [
  ['agami', 31.1134, 29.7561, 0, 31.0936, 29.7681, 0],
  ['stanley', 31.2342, 29.9494, 0, 31.2363, 29.9437, 0],
  ['miami-alexandria', 31.2748, 30.0014, 0, 31.2738, 30.0034, 0],
  ['montaza', 31.2882, 30.0211, 15, 31.2885, 30.0184, 15],
  ['marsa-matrouh', 31.3575, 27.2304, 15, 31.3543, 27.2453, 15],
  ['sidi-abdel-rahman', 30.9823, 28.7593, 15, 30.982, 28.7667, 15],
  ['hacienda-bay', 30.9838, 28.7399, 15, 30.9813, 28.7391, 15],
  ['marina', 31.0028, 28.6685, 15, 31.0205, 28.6748, 15],
  ['gamasa', 31.4467, 31.5429, 15, 31.4425, 31.5424, 15],
  ['damietta', 31.5057, 31.8125, 15, 31.5, 31.82, 15],
  ['port-said', 31.2733, 32.3049, 10, 31.2653, 32.3019, 10],
  ['arish', 31.1375, 33.7792, 25, 31.1315, 33.7996, 25],
  ['hurghada-marina', 27.2612, 33.8129, 90, 27.2579, 33.8116, 90],
  ['sahl-hasheesh', 27.0335, 33.8844, 90, 27.0332, 33.8752, 90],
  ['el-gouna', 27.0335, 33.8844, 90, 27.3948, 33.6792, 90],
  ['safaga', 26.741, 33.9416, 90, 26.7416, 33.9379, 90],
  ['marsa-alam', 25.0725, 34.8971, 90, 25.0712, 34.8947, 90],
  ['abu-dabbab', 25.3373, 34.7379, 90, 25.3407, 34.7542, 90],
  ['sharm-el-sheikh', 27.9139, 34.33, 60, 27.9158, 34.33, 60],
  ['marsa-shagra', 25.3797, 34.7182, 90, 25.3896, 34.7336, 90],
  ['ain-sokhna', 29.5921, 32.3425, 90, 29.592, 32.3356, 90],
  ['ras-sedr', 29.5856, 32.7084, 90, 29.5906, 32.7153, 270],
  ['dahab-red-sea', 28.5103, 34.5173, 120, 28.5094, 34.5149, 120],
  ['nuweiba', 29.0352, 34.672, 120, 29.0374, 34.6747, 120],
  ['taba', 29.4895, 34.8955, 120, 29.4911, 34.8958, 120],
  ['ras-shitan', 29.1416, 34.8841, 120, 29.1649, 34.8111, 120],
  ['taba-heights', 29.4503, 34.8542, 120, 29.4316, 34.9058, 120],
];

async function setCoordinates(knex, values) {
  for (const [slug, lat, lng, facingDirection] of values) {
    await knex('beaches')
      .where({ slug })
      .update({ lat, lng, facing_direction_deg: facingDirection });
  }
}

export async function up(knex) {
  await setCoordinates(
    knex,
    beachCoordinates.map(([slug, lat, lng, facingDirection]) => [slug, lat, lng, facingDirection]),
  );
}

export async function down(knex) {
  await setCoordinates(
    knex,
    beachCoordinates.map(([slug, , , , lat, lng, facingDirection]) => [
      slug,
      lat,
      lng,
      facingDirection,
    ]),
  );
}
