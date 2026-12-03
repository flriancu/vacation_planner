import { useId } from 'react';
import { MAX_PEOPLE } from '../domain/people';
import type { Follow } from '../domain/schema';
import { useI18n } from '../i18n';
import type { PersonRow } from './PeoplePanel';
import { PersonMark } from './PersonMark';

interface Props {
  people: readonly PersonRow[];
  onToggle: (follow: Follow) => void;
}

/**
 * The people I follow as switches right above the days (PPL-4), for widths where the People
 * panel is not beside the calendar (on phones it sits behind the Legend toggle): each shows or
 * hides one person. A copy of my own plan is never drawn, so it has no switch.
 */
export function PeopleChips({ people, onToggle }: Props) {
  const { t } = useI18n();
  const labelId = useId();
  return (
    <div className="people-chips" role="group" aria-labelledby={labelId}>
      <span id={labelId} className="people-chips-label">
        {t('people.chips')}
      </span>
      {people
        .filter((p) => p.state !== 'own')
        .map((p) => (
          <button
            key={p.follow.id}
            type="button"
            className="chip"
            aria-pressed={!p.follow.hidden}
            onClick={() => onToggle(p.follow)}
            {...(p.state === 'tooMany' && { 'data-tip': t('people.tooMany', { max: MAX_PEOPLE }) })}
          >
            {p.mark !== undefined && <PersonMark mark={p.mark} />}
            <span className="chip-name">{p.name}</span>
          </button>
        ))}
    </div>
  );
}
