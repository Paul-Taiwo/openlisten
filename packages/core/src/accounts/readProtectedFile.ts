import { constants } from 'node:fs';
import { open } from 'node:fs/promises';

import {
  GROUP_WORLD_FILE_MODE,
  PROTECTED_FILE_READ_FAILED,
} from '../constants.ts';
import { safeErrorDiagnostic } from '../logger/safeErrorDiagnostic.ts';
import type { Logger } from '../types.ts';

export async function readProtectedFile(
  path: string,
  maxBytes: number,
  logger: Logger,
): Promise<string | null> {
  if (process.platform === 'win32' || process.getuid === undefined) return null;
  try {
    const file = await open(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const stat = await file.stat();
      if (
        !stat.isFile() ||
        stat.uid !== process.getuid() ||
        (stat.mode & GROUP_WORLD_FILE_MODE) !== 0 ||
        stat.size === 0 ||
        stat.size > maxBytes
      )
        return null;
      const buffer = Buffer.alloc(maxBytes + 1);
      let size = 0;
      while (size < buffer.length) {
        const { bytesRead } = await file.read(
          buffer,
          size,
          buffer.length - size,
          size,
        );
        if (bytesRead === 0) break;
        size += bytesRead;
      }
      return size > maxBytes
        ? null
        : buffer
            .subarray(0, size)
            .toString('utf8')
            .replace(/\r?\n$/, '');
    } finally {
      await file.close();
    }
  } catch (error) {
    logger.warn(safeErrorDiagnostic(error), PROTECTED_FILE_READ_FAILED);
    return null;
  }
}
