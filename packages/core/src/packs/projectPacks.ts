export function projectPacks<Pack extends { id: string }>(
  installed: Pack[],
  project: { packs: string[] },
): Pack[] {
  return project.packs.flatMap((code) =>
    installed.filter((pack) => pack.id === code),
  );
}
