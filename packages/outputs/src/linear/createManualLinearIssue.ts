import type {
  LinearAccess,
  LinearIssueRequest,
  LinearIssueResult,
  OutputOptions,
} from '../types.ts';
import { createLinearIssue } from './createLinearIssue.ts';
import { manualLinearTransport } from './manualLinearTransport.ts';

export function createManualLinearIssue(
  access: LinearAccess,
  request: LinearIssueRequest,
  options: OutputOptions,
): Promise<LinearIssueResult> {
  return createLinearIssue(manualLinearTransport(access, options), request);
}
