import type { InstanceSaveEvent, InstanceSaveState } from '../types.ts';

export function instanceSaveReducer(
  state: InstanceSaveState,
  event: InstanceSaveEvent,
): InstanceSaveState {
  switch (event.type) {
    case 'submit':
      return state.pending
        ? state
        : { outcome: null, proposal: event.form, pending: true };
    case 'result':
      return {
        outcome: event.outcome,
        proposal: event.outcome.status === 'ok' ? null : state.proposal,
        pending: false,
      };
    case 'edited':
      return state.outcome?.status === 'confirm'
        ? { outcome: null, proposal: null, pending: state.pending }
        : state;
    case 'dismiss':
      return { ...state, outcome: null };
  }
}
