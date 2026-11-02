import 'server-only';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { SESSION_COOKIE } from '../constants.ts';
import { serverMembers } from '../server/serverMembers.ts';

export async function membersData(workspaceId: string) {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const data =
    token === undefined ? null : await serverMembers().list(token, workspaceId);
  if (data === null) notFound();
  return data;
}
