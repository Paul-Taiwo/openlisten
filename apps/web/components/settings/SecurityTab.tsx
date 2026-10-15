import { logout } from '../../app/login/logout.ts';
import { Button } from '../ui/button.tsx';
import { McpSetupDialog } from './McpSetupDialog.tsx';

export function SecurityTab() {
  return (
    <section className="max-w-[760px]">
      <h2 className="settings-heading">Access</h2>
      <p className="settings-lead">
        This instance has one admin. The admin password is managed by the
        operator.
      </p>
      <div className="flex items-center justify-between gap-4 border-b py-4">
        <div>
          <b className="font-semibold">Signed session</b>
          <p className="mt-[5px] text-xs text-muted-foreground">
            HTTP-only cookie. All app pages require login.
          </p>
        </div>
        <span className="tag text-brand">Active</span>
      </div>
      <div className="flex items-center justify-between gap-4 border-b py-4">
        <div>
          <b className="font-semibold">MCP</b>
          <p className="mt-[5px] text-xs text-muted-foreground">
            Local stdio or authenticated HTTP. Read and write tools are enabled.
          </p>
        </div>
        <McpSetupDialog />
      </div>
      <div className="mt-6 border-t" />
      <form action={logout} className="pt-2">
        <Button
          type="submit"
          variant="ghost"
          className="h-8 px-0 text-brand hover:bg-transparent max-sm:h-11"
        >
          Sign out
        </Button>
      </form>
    </section>
  );
}
