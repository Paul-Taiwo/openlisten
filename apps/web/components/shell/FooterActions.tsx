import { logout } from '../../app/login/logout.ts';
import { Icon } from '../Icon.tsx';
import { ThemeToggle } from '../ThemeToggle.tsx';
import { Button } from '../ui/button.tsx';

export function FooterActions() {
  return (
    <div className="flex items-center">
      <ThemeToggle />
      <form action={logout}>
        <Button
          type="submit"
          variant="ghost"
          aria-label="Sign out"
          className="h-[34px] w-8"
        >
          <Icon name="sign-out" />
        </Button>
      </form>
    </div>
  );
}
