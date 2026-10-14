import { logout } from '../../app/login/logout.ts';
import { currentTheme } from '../../lib/theme/currentTheme.ts';
import { toggleTheme } from '../../lib/theme/toggleTheme.ts';
import { Icon } from '../Icon.tsx';
import { Button } from '../ui/button.tsx';

export async function FooterActions() {
  const dark = (await currentTheme()) === 'dark';
  return (
    <div className="flex items-center">
      <form action={toggleTheme}>
        <Button
          type="submit"
          variant="ghost"
          aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}
          className="h-[34px] w-8"
        >
          <Icon name={dark ? 'sun' : 'moon'} />
        </Button>
      </form>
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
