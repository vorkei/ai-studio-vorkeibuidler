import type { ReactNode } from 'react';

interface AppThumbnailProps {
  /** The page to draw; without it the children are shown. */
  html: string | null;
  title: string;
  /** Apps draw themselves with scripts, the samples do not need them. */
  scripts?: boolean;
  onLoad?: () => void;
  className?: string;
  children?: ReactNode;
}

/** A page drawn at desktop width and scaled down to the box. Nobody can press or focus it. */
export function AppThumbnail({ html, title, scripts = false, onLoad, className = '', children }: AppThumbnailProps) {
  return (
    <div className={`relative aspect-[16/9] overflow-hidden bg-raised [container-type:inline-size] ${className}`}>
      {html ? (
        <iframe
          title={title}
          sandbox={scripts ? 'allow-scripts' : ''}
          loading="lazy"
          tabIndex={-1}
          aria-hidden="true"
          inert
          srcDoc={html}
          onLoad={onLoad}
          className="absolute left-0 top-0 h-[720px] w-[1280px] origin-top-left border-0 bg-paper pointer-events-none [transform:scale(calc(100cqw/1280px))]"
        />
      ) : (
        children
      )}
    </div>
  );
}
