import type { BriefSchedule, Config, Project } from '../types.ts';

export function briefSchedule(
  project: Pick<Project, 'briefTime' | 'briefTimezone' | 'briefQuietDay'>,
  config: Config,
): BriefSchedule {
  return {
    time: project.briefTime ?? config.BRIEF_TIME,
    timezone: project.briefTimezone ?? config.BRIEF_TIMEZONE,
    quietDay: project.briefQuietDay ?? config.BRIEF_QUIET_DAY,
  };
}
