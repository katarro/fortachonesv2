import type { User } from '../lib/types';
import { Format } from '../lib/format';

/** Avatar + "<prefix> <nombre> · fecha". Mientras los perfiles cargan muestra placeholders del mismo tamano. */
export default function ByLine({ prefix, author, loading, date }: {
  prefix: string;
  author: User | undefined;
  loading: boolean;
  date: string;
}) {
  return (
    <>
      {author
        ? (
          <svg className="avatar" data-user={author.username} viewBox="0 0 120 120" aria-hidden="true">
            <use href={`#${author.face}`} />
          </svg>
        )
        : loading && <span className="avatar sk-block" aria-hidden="true" />}
      <span>
        {prefix} <b>{author ? author.display_name : loading ? <span className="sk-line inline" aria-hidden="true" /> : undefined}</b> · {Format.dayMonth(date)}
      </span>
    </>
  );
}
