import { ownerContext } from './ownerContext.ts';

export function pageScope() {
  return Promise.resolve({
    context: ownerContext,
    workspace: {
      id: ownerContext.workspaceId,
      name: 'Default workspace',
      role: ownerContext.role,
    },
  });
}
