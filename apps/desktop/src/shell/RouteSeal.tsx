import type { Track } from '../contract';

export function RouteSeal({track, ascendant=false}: {track: Track; ascendant?: boolean}) {
  const segments = ascendant ? 8 : 24;
  return <svg aria-hidden className="atlas-seal" data-ascendant={ascendant} viewBox="-50 -50 100 100" fill="none" stroke="currentColor">
    <circle r="41" strokeOpacity=".38" />
    <circle r="35" strokeWidth="4" strokeOpacity=".21" />
    {track.total > 0 && <circle r="35" strokeWidth="4" transform="rotate(-90)" pathLength={track.total}
      strokeDasharray={`${track.completed} ${track.total}`} />}
    {Array.from({length:segments},(_,i)=><path key={i} d="M0-33V-38 M0-42V-45" transform={`rotate(${360*i/segments})`} />)}
    <path d="M0-47 3-40 0-37 -3-40Z M0 47 3 40 0 37 -3 40Z" fill="currentColor" />
    <g strokeLinejoin="round" strokeWidth="1.5">
      {ascendant ? <>
        <path d="M-24-13 -16 12 0 22 16 12 24-13 11 0 0-21 -11 0Z M0 22V8 M-15 11 0 8 15 11" />
        <path d="M0-12 5 0 0 6 -5 0Z" fill="currentColor" />
        <path d="m-21-3 10 9 6-5m26-4-10 9-6-5" />
      </> : <>
        <path d="M0 20 0-2 -14-15 M0-2 14-15 M-21 3-10 13 0 9 10 13 21 3 M0-2V-23" />
        {[[0,20],[0,-23],[-14,-15],[14,-15],[-21,3],[21,3]].map(([cx,cy])=><circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="2.6" fill="var(--surface)" />)}
        <path d="M0-10 6-2 0 6 -6-2Z" fill="currentColor" />
      </>}
    </g>
  </svg>;
}
