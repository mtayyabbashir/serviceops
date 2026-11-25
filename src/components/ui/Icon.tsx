import { ICON_PATHS, type IconName } from './icon-paths';

/** Prototype `I(name, size)`. Renders static SVG path constants from icon-paths.ts (never user data). */
export function Icon({ name, size = 17 }: { name: IconName; size?: number }) {
  return (
    <svg
      className="ico"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.85}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      dangerouslySetInnerHTML={{ __html: ICON_PATHS[name] }}
    />
  );
}
