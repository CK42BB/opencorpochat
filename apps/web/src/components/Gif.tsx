// SPDX-License-Identifier: AGPL-3.0-only
// Showing GIFs: autoplaying, or as a still frame with a play button (reduced motion,
// or when the person turned autoplay off).
import { useEffect, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import type { Gif } from '@opensuite/chat-shared';
import { useAutoplayGifs } from '../lib/reactions';
import { t } from '../lib/i18n';

export const GIF_SOURCE_LABEL: Record<Gif['source'], string> = {
  giphy: 'GIPHY',
  tenor: 'Tenor',
  library: '',
};

/** Draws the first frame of an animated image, for sources without a still. */
function FirstFrame({ src, width, height }: { src: string; width: number; height: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const img = new Image();
    img.onload = () => {
      const c = ref.current;
      c?.getContext('2d')?.drawImage(img, 0, 0, c.width, c.height);
    };
    img.src = src;
  }, [src]);
  return <canvas ref={ref} width={width} height={height} aria-hidden="true" />;
}

export function fitGif(g: Pick<Gif, 'width' | 'height'>, maxW: number, maxH: number) {
  const w = g.width || maxW;
  const h = g.height || maxH;
  const scale = Math.min(1, maxW / w, maxH / h);
  return { width: Math.round(w * scale), height: Math.round(h * scale) };
}

export function GifMedia({
  gif,
  width,
  height,
  playing,
}: {
  gif: Gif;
  width: number;
  height: number;
  playing: boolean;
}) {
  const label = gif.title || t('GIF');
  const [failed, setFailed] = useState(false);
  const onError = () => setFailed(true);
  // The provider may have removed it, or the network blocks it.
  if (failed)
    return (
      <span
        className="gif-missing faint small"
        style={{ width, height }}
        role="img"
        aria-label={label}
      >
        {t('GIF unavailable')}
      </span>
    );
  if (playing && gif.mp4)
    return (
      <video
        src={gif.mp4}
        poster={gif.still ?? undefined}
        width={width}
        height={height}
        autoPlay
        loop
        muted
        playsInline
        aria-label={label}
        onError={onError}
      />
    );
  if (playing)
    return <img src={gif.url} alt={label} width={width} height={height} onError={onError} />;
  if (gif.still)
    return <img src={gif.still} alt={label} width={width} height={height} onError={onError} />;
  return <FirstFrame src={gif.url} width={width} height={height} />;
}

/** A GIF in a message. */
export function GifView({ gif }: { gif: Gif }) {
  const autoplay = useAutoplayGifs();
  const [playing, setPlaying] = useState(autoplay);
  useEffect(() => setPlaying(autoplay), [autoplay]);
  const { width, height } = fitGif(gif, 360, 280);
  const via = GIF_SOURCE_LABEL[gif.source];
  return (
    <figure className="gif" style={{ width }}>
      <button
        className="gif-frame"
        style={{ width, height }}
        onClick={() => setPlaying(!playing)}
        aria-label={playing ? t('Pause GIF') : t('Play GIF')}
        aria-pressed={playing}
        title={gif.title || undefined}
      >
        <GifMedia gif={gif} width={width} height={height} playing={playing} />
        {!playing && (
          <span className="gif-play" aria-hidden="true">
            <Play size={16} /> GIF
          </span>
        )}
      </button>
      {via && <figcaption className="faint small">{t('via {source}', { source: via })}</figcaption>}
    </figure>
  );
}
