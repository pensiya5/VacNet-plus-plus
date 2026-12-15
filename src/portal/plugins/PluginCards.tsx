import type { PluginCard } from './pluginTypes';
import styles from '../portal.module.css';
import live from '../live.module.css';

export function PluginCards({
  cards,
  variant,
  onAction,
}: {
  cards: readonly PluginCard[];
  variant: 'metrics' | 'review';
  onAction: (pluginId: string, key: string) => void;
}) {
  if (cards.length === 0) return null;
  return (
    <div className={variant === 'review' ? live.reviewCards : live.metricsCards}>
      {cards.map((card) => (
        <section key={`${card.pluginId}:${card.slot}`} className={live.pluginCard} aria-label={card.title}>
          <header className={live.pluginCardHeader}>
            <h3>{card.title}</h3>
          </header>
          {card.text && <p className={live.pluginCardText}>{card.text}</p>}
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
          {card.actions && card.actions.length > 0 && (
            <div className={live.pluginCardActions}>
              {card.actions.map((action) => (
                <button key={action.key} type="button" className={styles.quiet + ' ' + live.outlineButton + ' ' + live.pluginItemButton}
                  onClick={() => onAction(card.pluginId, action.key)}>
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
