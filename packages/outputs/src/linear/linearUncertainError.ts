export class LinearUncertainError extends Error {
  constructor(options: { cause: unknown }) {
    super('Linear request outcome is unknown', options);
    this.name = 'LinearUncertainError';
  }
}
