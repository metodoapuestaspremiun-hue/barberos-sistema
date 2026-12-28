export function getProgressBar(
  current: number,
  target: number,
  style: "classic" | "modern" = "classic"
): string {
  const filledCount = Math.min(Math.max(current, 0), target);
  const emptyCount = Math.max(target - filledCount, 0);

  if (style === "modern") {
    const bar = "▰".repeat(filledCount) + "▱".repeat(emptyCount);
    const percentage = target > 0 ? Math.round((filledCount / target) * 100) : 0;
    return `${bar} ${current} de ${target} (${percentage}%)`;
  }

  const bar = "█".repeat(filledCount) + "░".repeat(emptyCount);
  return `[${bar}] ${current} de ${target}`;
}
