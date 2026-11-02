import { OutboundRefusedError } from './outboundRefusedError.ts';
import { WorkStoppedError } from './workStoppedError.ts';

function carriesResponse(error: Error): boolean {
  return (
    ('status' in error && error.status !== undefined) ||
    ('response' in error && error.response !== undefined)
  );
}

export function refusedBeforeDispatch(error: unknown): boolean {
  let refused = false;
  let link = error;
  while (link instanceof Error) {
    if (link instanceof WorkStoppedError) refused = true;
    else if (link instanceof OutboundRefusedError) {
      if (link.dispatched) return false;
      refused = true;
    } else if (carriesResponse(link)) return false;
    link = link.cause;
  }
  return refused;
}
