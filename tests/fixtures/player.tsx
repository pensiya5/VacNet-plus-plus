import { render } from 'preact';
import { useState } from 'preact/hooks';
import { VideoPlayer } from './VideoPlayer';

const src = new URL('./demo-review.webm', import.meta.url).href;

function Fixture() {
  const [cleared, setCleared] = useState(false);
  return <>
    <VideoPlayer src={cleared ? '' : src} markers={[2, 8]} />
    <button type="button" onClick={() => setCleared(true)}>Clear video</button>
  </>;
}

render(<Fixture />, document.getElementById('app')!);
