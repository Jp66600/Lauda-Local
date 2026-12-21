import React from 'react';
import { twMerge } from 'tailwind-merge';

export interface MediaFileNameProps {
  name: string;
  title?: string;
  truncate?: boolean;
  breakAll?: boolean;
  className?: string;
  'data-testid'?: string;
}

const MEDIA_FILENAME_PATTERN = /([^\\/;:\r\n]+\.(?:wav|mp3|m4a|aac|flac|ogg|opus|wma|aiff|aif|mp4|mkv|webm|mov|avi|m4v|mpg|mpeg|wmv|ts|mts|3gp|flv))(?=$|[;\s.,)])/gi;

/** Renders a media or work filename with the semantic high-contrast theme token. */
export const MediaFileName: React.FC<MediaFileNameProps> = ({
  name,
  title,
  truncate = false,
  breakAll = false,
  className,
  'data-testid': testId,
}) => {
  if (!name) return null;
  return (
    <span
      data-media-file="true"
      data-testid={testId}
      title={title}
      className={twMerge(
        'text-lauda-media font-semibold',
        truncate && 'inline-block max-w-full truncate align-bottom',
        breakAll && 'break-all',
        className,
      )}
    >
      {name}
    </span>
  );
};

/** Splits plain message text so embedded media filenames render with MediaFileName without HTML injection. */
export function renderTextWithMediaFileNames(text: string): React.ReactNode {
  if (!text) return text;
  const parts = text.split(MEDIA_FILENAME_PATTERN);
  if (parts.length <= 1) return text;
  return parts.map((part, index) => (
    index % 2 === 1
      ? <MediaFileName key={`${part}-${index}`} name={part} />
      : <React.Fragment key={index}>{part}</React.Fragment>
  ));
}
