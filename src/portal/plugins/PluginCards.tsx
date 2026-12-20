import { useEffect, useState } from 'preact/hooks';
import type { PluginCard } from './pluginTypes';
import styles from '../portal.module.css';
import live from '../live.module.css';

function CardInput({
  input,
}: {
  input: NonNullable<PluginCard['input']>;
}) {
  const [value, setValue] = useState(input.value);
  useEffect(() => {
    setValue(input.value);
  }, [input.id, input.value]);

  return (
    <label className={styles.field}>
      {input.label}
      {input.multiline ? (
        <textarea
          rows={3}
          maxLength={input.maxLength}
          placeholder={input.placeholder}
          value={value}
          onInput={(event) => setValue(event.currentTarget.value)}
        />
      ) : (
        <input
          type="text"
          maxLength={input.maxLength}
          placeholder={input.placeholder}
          value={value}
          onInput={(event) => setValue(event.currentTarget.value)}
        />
      )}
    </label>
  );
}

export function PluginCards({
  cards,
  variant,
  onAction,
}: {
  cards: readonly PluginCard[];
  variant: PluginCard['slot'];
  onAction: (pluginId: string, key: string, input?: string) => void;
}) {
  if (cards.length === 0) return null;
  return (
    <div className={variant === 'review' ? live.reviewCards : variant === 'statistics' ? live.statisticsCards : live.metricsCards}>
      {cards.map((card) => (
        <section
          key={`${card.pluginId}:${card.slot}`}
          className={live.pluginCard}
          data-tone={card.tone}
          aria-label={card.title}
        >
          <header className={live.pluginCardHeader}>
            <h3>{card.title}</h3>
          </header>
          {card.text && <p className={live.pluginCardText}>{card.text}</p>}
          {card.rows && card.rows.length > 0 && (
            <dl className={live.pluginCardRows}>
              {card.rows.map((row, index) => (
                <div key={`${index}:${row.label}`}>
                  <dt>{row.label}</dt>
                  <dd>{row.value}</dd>
                </div>
              ))}
            </dl>
          )}
          {card.progress && (
            <div className={live.pluginProgress}>
              {card.progress.label && <span className={styles.muted}>{card.progress.label}</span>}
              <progress max={1} value={card.progress.value} />
            </div>
          )}
          {card.bars && card.bars.length > 0 && (
            <ul className={live.pluginBars}>
              {card.bars.map((bar, index) => (
                <li key={`${index}:${bar.label}`}>
                  <div className={live.pluginBarMeta}>
                    <span>{bar.label}</span>
                    <span>{Math.round(bar.value * 100)}%</span>
                  </div>
                  <div className={live.pluginBarTrack} aria-hidden="true">
                    <span style={{ width: `${Math.round(bar.value * 100)}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
          {card.input && <CardInput key={card.input.id ?? 'input'} input={card.input} />}
          {card.actions && card.actions.length > 0 && (
            <div className={live.pluginCardActions}>
              {card.actions.map((action) => (
                <button
                  key={action.key}
                  type="button"
                  title={action.title}
                  aria-pressed={action.active !== undefined ? action.active : undefined}
                  className={styles.quiet + ' ' + live.outlineButton + ' ' + live.pluginItemButton}
                  onClick={(event) => {
                    const field = event.currentTarget.closest('section')?.querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea');
                    onAction(card.pluginId, action.key, field?.value);
                  }}
                >
                  {action.label}
                </button>
              ))}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
