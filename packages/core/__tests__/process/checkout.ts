import { fileURLToPath } from 'node:url';

export const CHECKOUT =
  process.env.OPENLISTEN_TEST_CHECKOUT ??
  fileURLToPath(new URL('../../../../', import.meta.url));
