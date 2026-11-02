import { cn } from 'cn';

import type { SettingsProject } from '../../lib/types.ts';
import { ReadFacts } from './ReadFacts.tsx';

export function ProjectFacts({ project }: { project: SettingsProject }) {
  const { product } = project;
  const rows: [string, string][] = [
    ['Product name', product.name],
    ['Website', product.website],
    ['Description', product.description],
  ];
  if (product.xHandle !== '') rows.push(['Product X handle', product.xHandle]);
  return (
    <div className="max-w-[760px]">
      <section className="pb-6">
        <h2 className="settings-heading">Project</h2>
        <ReadFacts rows={rows} />
      </section>
      <section className="settings-section">
        <h2 className="settings-heading">Keywords</h2>
        <ul className="flex flex-wrap gap-2">
          {project.keywords.map((keyword) => (
            <li key={keyword} className="tag">
              {keyword}
            </li>
          ))}
        </ul>
      </section>
      <section className="settings-section">
        <h2 className="settings-heading">Region packs</h2>
        {project.packs.length === 0 ? (
          <p className="text-muted-foreground">
            No region pack. Global labels only.
          </p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {project.packs.map((pack) => (
              <li
                key={pack.id}
                className={cn(
                  'tag',
                  pack.installed ? 'text-brand' : 'text-(--warning)',
                )}
              >
                {pack.id.toUpperCase()} · {pack.name}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
