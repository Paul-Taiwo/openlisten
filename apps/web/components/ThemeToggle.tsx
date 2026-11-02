import { currentTheme } from '../lib/theme/currentTheme.ts';
import { toggleTheme } from '../lib/theme/toggleTheme.ts';
import { Icon } from './Icon.tsx';
import { Button } from './ui/button.tsx';

export async function ThemeToggle() {
  const dark = (await currentTheme()) === 'dark';
  return (
    <form action={toggleTheme}>
      <Button
        type="submit"
        variant="ghost"
        aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}
        className="h-[34px] w-8 max-sm:size-11"
      >
        <Icon name={dark ? 'sun' : 'moon'} />
      </Button>
    </form>
  );
}
