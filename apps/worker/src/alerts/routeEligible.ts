export function routeEligible(
  routeCreatedAt: Date | null,
  classifiedAt: Date | null,
): boolean {
  if (classifiedAt === null) return false;
  return routeCreatedAt === null || routeCreatedAt <= classifiedAt;
}
