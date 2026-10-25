import type { NetworkApprovalEvent, NetworkApprovalState } from '../types.ts';

export function networkApprovalReducer(
  state: NetworkApprovalState,
  event: NetworkApprovalEvent,
): NetworkApprovalState {
  switch (event.type) {
    case 'submit':
      return state.pending ? state : { ...state, pending: true };
    case 'result': {
      const { outcome } = event;
      if (outcome.status === 'confirm') {
        const { proposal, risks, addresses } = outcome;
        return {
          outcome: null,
          confirmation: { proposal, risks, addresses },
          pending: false,
        };
      }
      return {
        outcome,
        confirmation: outcome.status === 'password' ? state.confirmation : null,
        pending: false,
      };
    }
    case 'back':
    case 'refreshed':
      return state.pending
        ? state
        : { outcome: null, confirmation: null, pending: false };
  }
}
