const LEVEL_RANK = Object.freeze({
  green: 0,
  yellow: 1,
  orange: 2,
  red: 3,
});

export function evaluateRiskTransition({
  previousLevel,
  currentLevel,
  pendingLevel = null,
  pendingFromLevel = null,
  pendingCycles = 0,
  lastNotifiedAt = null,
  now = new Date(),
  cooldownMinutes,
  hysteresisCycles,
}) {
  const knownPrevious = Object.hasOwn(LEVEL_RANK, previousLevel);
  const knownCurrent = Object.hasOwn(LEVEL_RANK, currentLevel);
  const changed = Boolean(previousLevel) && previousLevel !== currentLevel;
  const writeAlertLog = changed && knownPrevious && knownCurrent;
  const worsened =
    knownPrevious && knownCurrent && LEVEL_RANK[currentLevel] > LEVEL_RANK[previousLevel];

  let nextPendingLevel = pendingLevel;
  let nextPendingFromLevel = pendingFromLevel;
  let nextPendingCycles = pendingCycles;
  if (worsened) {
    nextPendingCycles = pendingLevel === currentLevel ? pendingCycles + 1 : 1;
    nextPendingFromLevel = pendingLevel === currentLevel ? pendingFromLevel : previousLevel;
    nextPendingLevel = currentLevel;
  } else if (pendingLevel) {
    if (knownCurrent && currentLevel === pendingLevel) {
      nextPendingCycles += 1;
    } else {
      nextPendingLevel = null;
      nextPendingFromLevel = null;
      nextPendingCycles = 0;
    }
  }

  const cooldownElapsed =
    !lastNotifiedAt ||
    now.getTime() - new Date(lastNotifiedAt).getTime() >= cooldownMinutes * 60 * 1000;
  const shouldNotify =
    knownCurrent &&
    nextPendingLevel === currentLevel &&
    nextPendingCycles >= hysteresisCycles &&
    cooldownElapsed;

  return {
    changed,
    writeAlertLog,
    worsened,
    shouldNotify,
    pendingLevel: nextPendingLevel,
    pendingFromLevel: nextPendingFromLevel,
    pendingCycles: nextPendingCycles,
  };
}

export function isSubscriptionEligible(minimumLevel, currentLevel, previousLevel) {
  if (!Object.hasOwn(LEVEL_RANK, minimumLevel)) return false;
  if (!Object.hasOwn(LEVEL_RANK, currentLevel) || !Object.hasOwn(LEVEL_RANK, previousLevel)) {
    return false;
  }
  return (
    LEVEL_RANK[currentLevel] > LEVEL_RANK[previousLevel] &&
    LEVEL_RANK[currentLevel] >= LEVEL_RANK[minimumLevel]
  );
}
