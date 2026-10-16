import { cn } from 'cn';

import {
  LLM_PROVIDER_OPTIONS,
  OLLAMA_ADDRESS_HELP,
  SELECT_CLASS,
} from '../../lib/constants.ts';
import { priceHelp } from '../../lib/connections/priceHelp.ts';
import type { ConnectionsFormState } from '../../lib/types.ts';
import { Label } from '../ui/label.tsx';
import { ConnectionSecret } from './ConnectionSecret.tsx';
import { ConnectionText } from './ConnectionText.tsx';

export function LlmFields({
  form,
  columns,
}: {
  form: ConnectionsFormState;
  columns: string;
}) {
  const provider = form.values.LLM_PROVIDER;
  return (
    <>
      <div className={cn('grid gap-4', columns)}>
        <div className="grid content-start gap-[7px]">
          <Label
            htmlFor="connection-LLM_PROVIDER"
            className="leading-normal font-medium"
          >
            Provider
          </Label>
          <select
            id="connection-LLM_PROVIDER"
            disabled={form.locked}
            value={provider}
            onChange={(event) => {
              form.setValue('LLM_PROVIDER', event.target.value);
            }}
            className={SELECT_CLASS}
          >
            {LLM_PROVIDER_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <ConnectionText form={form} name="LLM_MODEL" label="Model" />
      </div>
      {provider === 'anthropic' ? (
        <ConnectionSecret
          form={form}
          name="ANTHROPIC_API_KEY"
          label="Anthropic API key"
        />
      ) : null}
      {provider === 'openai' ? (
        <ConnectionSecret
          form={form}
          name="OPENAI_API_KEY"
          label="OpenAI API key"
        />
      ) : null}
      {provider === 'ollama' ? (
        <ConnectionText
          form={form}
          name="OLLAMA_BASE_URL"
          label="Ollama base URL"
          help={OLLAMA_ADDRESS_HELP}
        />
      ) : (
        <div className={cn('grid gap-4', columns)}>
          <ConnectionText
            form={form}
            name="LLM_PRICE_INPUT_PER_MTOK"
            label="Input price per million tokens"
            help={priceHelp(form.data, 'LLM_PRICE_INPUT_PER_MTOK')}
          />
          <ConnectionText
            form={form}
            name="LLM_PRICE_OUTPUT_PER_MTOK"
            label="Output price per million tokens"
            help={priceHelp(form.data, 'LLM_PRICE_OUTPUT_PER_MTOK')}
          />
        </div>
      )}
    </>
  );
}
