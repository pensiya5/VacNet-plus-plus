// Shift and event slow motion can overlap. A manual speed change supersedes both.
export function temporarySpeed(video: HTMLVideoElement) {
  const rates = new Map<string, number>();
  let applied: number | undefined;
  let initial = 1;
  let preferred = 1;

  return (owner: string, rate: number | null) => {
    if (applied !== undefined && (video.playbackRate !== applied || video.defaultPlaybackRate !== preferred)) {
      rates.clear();
      applied = undefined;
    }
    if (rate === null) {
      if (!rates.delete(owner)) return false;
    } else {
      if (!rates.size) {
        initial = video.playbackRate;
        preferred = video.defaultPlaybackRate;
      }
      if (rate >= initial) return false;
      rates.set(owner, rate);
    }
    const next = Math.min(initial, ...rates.values());
    applied = rates.size ? next : undefined;
    if (video.playbackRate !== next) video.playbackRate = next;
    return true;
  };
}
