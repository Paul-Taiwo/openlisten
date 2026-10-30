import { execFile } from 'node:child_process';

export function liveGroupMembers(
  group: number,
  timeoutMs: number,
): Promise<number> {
  return new Promise((settle, fail) => {
    const timer = setTimeout(() => {
      inspection.kill('SIGKILL');
      fail(new Error('Process group inspection timed out'));
    }, timeoutMs);
    const inspection = execFile(
      'ps',
      ['-A', '-o', 'pgid=,stat='],
      { encoding: 'utf8' },
      (error, stdout) => {
        clearTimeout(timer);
        if (error !== null) {
          fail(new Error('Process group inspection failed', { cause: error }));
          return;
        }
        settle(
          stdout
            .split('\n')
            .map((line) => line.trim().split(/\s+/))
            .filter(
              ([member, stat]) =>
                member === String(group) && !(stat ?? '').startsWith('Z'),
            ).length,
        );
      },
    );
  });
}
