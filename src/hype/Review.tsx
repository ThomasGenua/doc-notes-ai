import { useRef, useState, useImperativeHandle, useEffect, useMemo } from 'react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  CircleAlert,
  FileText,
  Headphones,
  Pause,
  Play,
  RotateCcw,
  Volume2,
} from 'lucide-react';
import { sampleDuration, sampleDurationQuote, sampleNoteSentence } from '../lib/sampleDuration';
import type { Action, Demo, Recording } from './model';

const clock = (s: number) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');

function Player({
  recording,
  bind,
}: {
  recording: Recording;
  bind: React.MutableRefObject<((start: number) => void) | null>;
}) {
  const audio = useRef<HTMLAudioElement>(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [error, setError] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const { peaks, duration, turns } = recording;
  // The clip ships inside the generated page as base64 JSON text; decode it to a
  // Blob URL instead of splicing DOM text into a data: URL string.
  const clip = useMemo(
    () =>
      URL.createObjectURL(
        new Blob([Uint8Array.from(atob(recording.audio), (char) => char.charCodeAt(0))], {
          type: 'audio/mpeg',
        }),
      ),
    [recording.audio],
  );
  useEffect(() => () => URL.revokeObjectURL(clip), [clip]);
  const active = turns.reduce((index, turn, i) => (time >= turn.start ? i : index), 0);
  function play(start?: number) {
    const el = audio.current!;
    if (start !== undefined) el.currentTime = start;
    el.play().catch((err) => {
      if (err.name !== 'AbortError') setError(true);
    });
  }
  useImperativeHandle(bind, () => play);
  useEffect(() => {
    const el = audio.current!;
    return () => el.pause();
  }, []);
  return (
    <section className="card source">
      <div className="card-title">
        <h2>
          <Headphones />
          Consultation
        </h2>
        <span className="subtle">Synthetic audio</span>
      </div>
      <audio
        ref={audio}
        preload="metadata"
        src={clip}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onError={() => setError(true)}
        onTimeUpdate={(e) => setTime(Math.min(e.currentTarget.currentTime, duration))}
      />
      <div className="player">
        <button
          aria-label={playing ? 'Pause recording' : 'Play recording'}
          className="play"
          onClick={() => (playing ? audio.current?.pause() : play())}
        >
          {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
        </button>
        <div className="wave">
          <svg aria-hidden="true" viewBox={`0 0 ${peaks.length * 4} 100`} preserveAspectRatio="none">
            {peaks.map((p, i) => (
              <rect
                key={i}
                x={i * 4}
                y={50 - Math.max(4, p) / 2}
                width={2.6}
                rx="1.3"
                height={Math.max(4, p)}
                fill={i / peaks.length < time / duration ? '#fff' : '#7adbc7'}
              />
            ))}
          </svg>
          <input
            aria-label="Seek recording"
            type="range"
            min={0}
            max={duration}
            step={0.1}
            value={time}
            aria-valuetext={clock(time)}
            onChange={(e) => {
              const position = e.currentTarget.valueAsNumber;
              audio.current!.currentTime = position;
              setTime(position);
            }}
          />
        </div>
        <button
          className="speed"
          aria-label={`Playback speed ${speed}×`}
          onClick={() => {
            const next = speed === 2 ? 1 : speed + 0.5;
            audio.current!.playbackRate = next;
            setSpeed(next);
          }}
        >
          {speed}×
        </button>
        <div className="time">
          <span>{clock(time)}</span>
          <span>{clock(duration)}</span>
        </div>
      </div>
      {error && <p role="status">Audio unavailable. Read the transcript below to continue.</p>}
      <button
        className="toggle-transcript"
        aria-controls="transcript"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        {expanded ? 'Hide' : 'Show'} transcript <ChevronDown />
      </button>
      <div className="transcript" id="transcript" data-expanded={expanded}>
        {turns.map(({ speaker, text, start }, i) => (
          <button
            className={`turn ${speaker}`}
            aria-current={(time > 0 || playing) && active === i ? 'true' : undefined}
            onClick={() => play(start)}
            key={i}
          >
            <span className="speaker">{speaker}</span>
            <span className="stamp">{clock(start)}</span>
            <span>{text}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

export function Review({
  data,
  corrected,
  dispatch,
}: {
  data: Demo;
  corrected: boolean;
  dispatch: (action: Action) => void;
}) {
  const player = useRef<((start: number) => void) | null>(null);
  const source = data.recording.turns.find((t) => t.text === sampleDurationQuote)!;
  const version = corrected ? 'corrected' : 'draft';
  const [start, end] = sampleNoteSentence(version).split(sampleDuration[version]);
  return (
    <>
      <Player recording={data.recording} bind={player} />
      <section className="card note">
        <div className="card-title">
          <h2>
            <FileText />
            Visit note
          </h2>
          <span className={corrected ? 'pill good' : 'pill warning'}>
            {corrected ? 'Corrected' : 'Draft for review'}
          </span>
        </div>
        <div className="soap">
          <h3>Subjective</h3>
          <p>
            {start}
            <mark className={corrected ? 'good' : 'warning'}>{sampleDuration[version]}</mark>
            {end} Never at rest. Companion reports shortness of breath on stairs.
          </p>
          <div className={`issue ${corrected ? 'fixed' : ''}`}>
            <div className="inline">
              <strong aria-live="polite">
                {corrected ? (
                  <>
                    <Check />
                    Duration corrected
                  </>
                ) : (
                  <>
                    <CircleAlert />
                    Check the duration
                  </>
                )}
              </strong>
              <button
                className="listen"
                onClick={() => player.current?.(source.start)}
                aria-label={'Play source quote at ' + clock(source.start)}
              >
                <Volume2 />
                {clock(source.start)}
              </button>
            </div>
            <p>“{source.text}”</p>
            <button className="correct" onClick={() => dispatch(corrected ? 'undo' : 'correct')}>
              {corrected ? (
                <>
                  <RotateCcw />
                  Undo correction
                </>
              ) : (
                <>
                  <Check />
                  Use {sampleDuration.corrected}
                </>
              )}
            </button>
          </div>
          <h3>Objective</h3>
          <p>Blood pressure and heart examination proposed. No findings documented.</p>
          <h3>Assessment</h3>
          <p>No diagnosis stated in the consultation.</p>
          <h3>Plan</h3>
          <p>Clinician proposes an ECG today. No order placed.</p>
        </div>
        <div className="card-bottom">
          <span>
            {corrected ? 'Check the full note before signing.' : 'Resolve the duration before signing.'}
          </span>
          <button className="primary" onClick={() => dispatch('sign')} disabled={!corrected}>
            Sign sample note
            <ArrowRight />
          </button>
        </div>
      </section>
    </>
  );
}
