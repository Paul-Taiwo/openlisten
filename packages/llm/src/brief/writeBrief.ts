import { briefDraftSchema } from '../schemas.ts';
import type { BriefInput, BriefResult, LlmProvider } from '../types.ts';
import { buildBriefPrompt } from './buildBriefPrompt.ts';
import { buildBriefSystemPrompt } from './buildBriefSystemPrompt.ts';

export async function writeBrief(
  provider: LlmProvider,
  input: BriefInput,
): Promise<BriefResult> {
  const refs = new Map(
    input.mentions.map((mention, index) => [
      `m${String(index + 1)}`,
      mention.id,
    ]),
  );
  const labels = new Set(input.mentions.map((mention) => mention.label));
  const outcome = await provider.complete({
    system: buildBriefSystemPrompt(input.project),
    prompt: buildBriefPrompt(input.mentions),
    schema: briefDraftSchema,
    schemaName: 'brief',
  });
  if (outcome.status !== 'ok') return { draft: null, usage: outcome.usage };
  const { overview, groups, actions } = outcome.value;
  return {
    draft: {
      overview,
      groups: new Map(
        groups
          .filter((group) => labels.has(group.label))
          .map((group) => [group.label, group.summary]),
      ),
      actions: actions.flatMap((action) => {
        const mentionId = refs.get(action.ref);
        return mentionId === undefined
          ? []
          : [{ mentionId, reason: action.reason }];
      }),
    },
    usage: outcome.usage,
  };
}
